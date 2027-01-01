/**
 * 桌面端云端模式 / 本机使用绑定 真实 Electron 验证（CDP）。
 *
 * 前置：
 *   1. docker compose up -d postgres && npm run prisma:cloud -- migrate deploy
 *   2. npm run build && npm run esbuild:electron && npm run electron:prepare && npm run cloud:build
 * 运行：node scripts/desktop-cloud-ui.e2e.cjs（脚本自起云端 API 于 127.0.0.1:3101，不占用 3001）
 *
 * 覆盖：
 *   A. 桌面端 /start →「云端门店」入口注册走 HTTP 落 PG，认证成功直接进入云端（不再二次选择使用方式），业务信道走 HTTP；
 *   B. 桌面端 /start →「本机使用」入口首次启用：入口内云端校验 → 自动离线凭据 + 本地绑定 + 本地长期会话，重启后本机模式免登录恢复。
 */
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn, spawnSync } = require("node:child_process");
const { Session, waitFor, sleep } = require("./ui-e2e-lib.cjs");

const ROOT = path.resolve(__dirname, "..");
const CLOUD_PORT = 3101;
const CLOUD_API = `http://127.0.0.1:${CLOUD_PORT}`;
let passed = 0;
const failures = [];
let cloudLogs = "";

/** 启动云端 API（独立端口，捕获 stdout 以读取 local-mock 验证码） */
async function startCloudServer() {
  const env = { ...process.env, PORT: String(CLOUD_PORT), HOST: "127.0.0.1" };
  delete env.NODE_ENV;
  const child = spawn(process.execPath, [path.join(ROOT, "dist", "cloud", "server.mjs")], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => (cloudLogs += d.toString()));
  child.stderr.on("data", (d) => (cloudLogs += d.toString()));
  await waitFor(async () => {
    try {
      const res = await fetch(`${CLOUD_API}/api/health`);
      return res.ok;
    } catch {
      return false;
    }
  }, 20000, 300);
  return child;
}

/** 生产构建不渲染 devCode 提示条（编译期剔除），从云端服务日志读取 mock 验证码 */
async function waitMockCode(phone) {
  return waitFor(async () => {
    const m = new RegExp(`REGISTER ${phone} 验证码：(\\d{6})`).exec(cloudLogs);
    return m ? m[1] : null;
  }, 15000, 200);
}
function check(name, cond, detail = "") {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(`${name}${detail ? `：${detail}` : ""}`);
    console.log(`  ✗ ${name}${detail ? `：${detail}` : ""}`);
  }
}

function psql(sql) {
  const r = spawnSync(
    "docker",
    ["compose", "exec", "-T", "postgres", "psql", "-U", "petera", "-d", "petera_cloud", "-tAc", sql],
    { cwd: ROOT, encoding: "utf8" }
  );
  if (r.status !== 0) throw new Error(`psql 失败：${r.stderr}`);
  return r.stdout.trim();
}

async function launch(port, userData) {
  const electronPath = require("electron");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_FORCE_IS_PACKAGED;
  env.ELECTRON_EMBEDDED = "1";
  env.PM_APP_PATH = path.join(ROOT, "dist", "app");
  env.PM_USER_DATA = userData;
  env.PETERA_CLOUD_API_URL = CLOUD_API;
  const child = spawn(
    electronPath,
    [".", "--no-sandbox", `--remote-debugging-port=${port}`],
    { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] }
  );
  const logs = [];
  child.stdout.on("data", (d) => logs.push(d.toString()));
  child.stderr.on("data", (d) => logs.push(d.toString()));

  const http = require("node:http");
  const targets = () =>
    new Promise((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}/json/list`, (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => {
            try {
              resolve(JSON.parse(body));
            } catch (e) {
              reject(e);
            }
          });
        })
        .on("error", reject);
    });

  const target = await waitFor(async () => {
    const list = await targets();
    return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || null;
  }, 40000).catch((e) => {
    console.error("Electron 启动日志：\n" + logs.join("").slice(-3000));
    throw e;
  });
  const session = new Session(target.webSocketDebuggerUrl);
  await session.connect();
  await session.send("Runtime.enable");
  await session.send("Page.enable");
  await waitFor(async () => {
    const p = await session.eval("location.pathname").catch(() => "");
    return p && p !== "";
  }, 40000);
  await sleep(1200);
  return { child, session, logs };
}

async function waitPath(session, pred, label, timeout = 45000) {
  let last = "";
  try {
    await waitFor(async () => {
      last = await session.eval("location.pathname").catch(() => "");
      return pred(last) ? last : null;
    }, timeout, 500);
  } catch {
    const text = await session.eval("document.body.innerText.slice(0, 500)").catch(() => "?");
    throw new Error(`等待路径超时（${label}），当前 pathname=${last}，页面文本：${text}`);
  }
  return last;
}

async function clickByText(session, keyword) {
  return session.eval(`
    (() => {
      const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
      const el = [...document.querySelectorAll('button, a, [role=tab]')]
        .find((e) => visible(e) && (e.innerText || '').includes(${JSON.stringify(keyword)}));
      if (!el) return false;
      el.click();
      return true;
    })()
  `);
}

async function goCloud(session) {
  await waitPath(session, (p) => p === "/start" || p === "/start/", "使用模式入口页");
  const ok = await clickByText(session, "云端模式");
  if (!ok) throw new Error("使用模式入口页未找到云端模式入口");
  await waitPath(session, (p) => p.startsWith("/cloud"), "云端页");
  await sleep(600);
}

async function goLocalEntry(session) {
  await waitPath(session, (p) => p === "/start" || p === "/start/", "使用模式入口页");
  const ok = await clickByText(session, "本机模式");
  if (!ok) throw new Error("使用模式入口页未找到本机模式入口");
  await waitPath(session, (p) => p === "/login" || p === "/login/", "本机模式入口页");
  await sleep(600);
}

async function registerOnCloud(session, { phone, name, storeName, password, submitText = "注册并创建门店" }) {
  // 切到注册 Tab（云端入口默认注册，本机首次启用默认登录，统一点击注册态标签）
  await session.eval(`
    (() => {
      const tab = [...document.querySelectorAll('[role=tab]')].find((t) => /注册/.test(t.innerText || ''));
      if (tab) tab.click();
      return !!tab;
    })()
  `);
  await sleep(400);
  await waitFor(async () => {
    const ready = await session.eval(`(() => {
      const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
      return [...document.querySelectorAll('input')].some(i => visible(i) && (i.placeholder||'').includes('门店名称'));
    })()`);
    return ready;
  }, 20000, 400);

  await session.eval(`
    (() => {
      const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
      const setVal = (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const inputs = [...document.querySelectorAll('input')].filter(visible);
      const pick = (kw) => inputs.find((i) => (i.placeholder || '').includes(kw));
      setVal(pick('手机号'), ${JSON.stringify(phone)});
      setVal(pick('姓名'), ${JSON.stringify(name)});
      setVal(pick('门店名称'), ${JSON.stringify(storeName)});
      setVal(pick('密码'), ${JSON.stringify(password)});
      return true;
    })()
  `);
  await sleep(300);
  const sent = await clickByText(session, "获取验证码");
  if (!sent) throw new Error("未找到获取验证码按钮");
  const code = await waitMockCode(phone);

  await session.eval(`
    (() => {
      const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
      const setVal = (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const input = [...document.querySelectorAll('input')].filter(visible).find((i) => (i.placeholder || '').includes('短信验证码'));
      setVal(input, ${JSON.stringify(code)});
      const cb = document.querySelector('input[type=checkbox]');
      if (cb && !cb.checked) cb.click();
      return true;
    })()
  `);
  await sleep(300);
  const submitted = await clickByText(session, submitText);
  if (!submitted) throw new Error(`未找到注册按钮：${submitText}`);
  // 认证成功后直达对应模式业务页（不再出现「选择使用方式」二次询问）
  await waitPath(session, (p) => p === "/" || p.startsWith("/pos"), "注册成功后直达业务页", 25000);
  await sleep(800);
}

async function openStoreSettings(session) {
  const clicked = await session.eval(`
    (() => {
      const a = [...document.querySelectorAll('a')].find((x) => (x.getAttribute('href') || '').startsWith('/settings'));
      if (!a) return false;
      a.click();
      return true;
    })()
  `);
  if (!clicked) throw new Error("未找到系统设置入口");
  await waitPath(session, (p) => p.includes("/settings"), "设置页", 25000);
}

async function waitStoreNameInput(session, expected) {
  try {
    return await waitFor(async () => {
      const v = await session.eval(
        `(() => { const el = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').startsWith('例如：宠纪')); return el ? el.value : null; })()`
      );
      return v === expected ? v : null;
    }, 25000, 500);
  } catch (e) {
    const diag = await session
      .eval(
        `JSON.stringify({ path: location.pathname, inputs: [...document.querySelectorAll('input')].map(i => ({ p: i.placeholder, v: i.value })), text: document.body.innerText.slice(0, 600) })`
      )
      .catch(() => "?");
    throw new Error(`等待门店名输入框超时（期望 ${expected}）：${diag}`);
  }
}

async function readLocalDb(userData, sql, args = []) {
  const { createClient } = require("@libsql/client");
  const dbPath = path.join(userData, "petmanager.db").replace(/\\/g, "/");
  const client = createClient({ url: `file:${dbPath}` });
  try {
    const rs = await client.execute({ sql, args });
    return rs.rows;
  } finally {
    client.close();
  }
}

async function stopApp(child, session) {
  if (!child || child.exitCode !== null) {
    try {
      session?.close();
    } catch {
      /* ignore */
    }
    return;
  }
  const exited = new Promise((resolve) => child.once("exit", resolve));
  // 走应用关闭流程（触发 Chromium 正常落盘 Local Storage / Local State），超时再兜底强杀
  try {
    await session?.eval("setTimeout(() => window.close(), 0); true");
  } catch {
    /* ignore */
  }
  try {
    session?.close();
  } catch {
    /* ignore */
  }
  await Promise.race([exited, sleep(9000)]);
  if (child.exitCode === null) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    await Promise.race([exited, sleep(2000)]);
  }
  // 等待调试端口彻底释放，避免下一次启动撞上单实例锁 / profile 锁
  const port = child.spawnargs?.find((a) => a.startsWith("--remote-debugging-port="));
  if (port) {
    const target = Number(port.split("=")[1]);
    for (let i = 0; i < 40; i++) {
      const alive = await new Promise((resolve) => {
        const req = require("node:http").get(
          { host: "127.0.0.1", port: target, path: "/json/version", timeout: 300 },
          (res) => {
            res.resume();
            resolve(true);
          }
        );
        req.on("error", () => resolve(false));
        req.on("timeout", () => {
          req.destroy();
          resolve(false);
        });
      });
      if (!alive) break;
      await sleep(200);
    }
  }
}

async function main() {
  const suffix = String(Date.now()).slice(-6);
  const phoneA = `139${suffix}01`;
  const phoneB = `139${suffix}02`;
  const storeA = `桌面云端店-${suffix}`;
  const storeB = `桌面本机店-${suffix}`;
  const password = "Abcd12345";
  const dirs = [];
  let serverChild = null;

  try {
    serverChild = await startCloudServer();
    // ================= A. 云端门店模式 =================
    console.log("\n[A] 桌面端云端门店模式（HTTP → PG）");
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "petera-decloud-"));
    dirs.push(dirA);
    let app = await launch(9355, dirA);
    let s = app.session;
    await goCloud(s);
    await registerOnCloud(s, { phone: phoneA, name: "云端老板", storeName: storeA, password });
    const bodyAfterRegister = await s.eval("document.body.innerText.slice(0, 400)");
    check(
      "桌面端 /cloud 注册成功直达云端，无「选择使用方式」二次询问",
      !bodyAfterRegister.includes("选择使用模式")
    );

    const pgUserA = psql(`SELECT id FROM "User" WHERE phone='${phoneA}'`);
    const pgStoreA = psql(`SELECT id FROM "Store" WHERE name='${storeA}'`);
    check("注册数据落 PostgreSQL（非本机 SQLite）", Boolean(pgUserA && pgStoreA), `user=${pgUserA} store=${pgStoreA}`);
    const localUserA = await readLocalDb(dirA, 'SELECT count(*) AS c FROM "User" WHERE phone = ?', [phoneA]);
    check("本机 SQLite 未写入该云端账号", Number(localUserA[0].c) === 0, `local=${localUserA[0].c}`);
    await sleep(400);
    const modeA = await s.eval(`localStorage.getItem("petera.desktop.mode")`);
    check("桌面模式标记为 CLOUD", modeA === "CLOUD", `mode=${modeA}`);
    await openStoreSettings(s);
    await waitStoreNameInput(s, storeA);
    check("CLOUD 模式业务信道走 HTTP：设置页显示云端门店名", true);
    const cloudTokenBeforeClose = await s.eval(`sessionStorage.getItem("pm.cloud.token") || ""`);
    await stopApp(app.child, s);

    // 云端模式持久登录：优雅关闭后重启，自动恢复云端会话并直接进入业务页
    const sessionFile = path.join(dirA, "cloud-session.enc");
    const encrypted = fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile).toString("latin1") : "";
    check(
      "云端会话经 safeStorage 加密落盘（非明文 token）",
      encrypted.length > 0 && !encrypted.includes(cloudTokenBeforeClose) && !encrypted.includes('"token"'),
      `len=${encrypted.length}`
    );
    app = await launch(9358, dirA);
    s = app.session;
    await waitPath(s, (p) => p === "/" || p.startsWith("/pos"), "重启后云端模式自动进入业务页");
    await sleep(800);
    const cloudRestart = await s.eval(`(async () => {
      const token = sessionStorage.getItem("pm.cloud.token") || "";
      const res = await window.desktop.cloudSession.load();
      return { mode: localStorage.getItem("petera.desktop.mode"), hasToken: token.length > 0, saved: res?.ok === true };
    })()`);
    check(
      "桌面端云端模式关闭重启后自动恢复登录",
      cloudRestart.mode === "CLOUD" && cloudRestart.hasToken && cloudRestart.saved,
      JSON.stringify(cloudRestart)
    );
    await openStoreSettings(s);
    await waitStoreNameInput(s, storeA);
    check("重启后云端设置页仍显示云端门店名（业务走 HTTP）", true);

    // 退出登录：清除安全存储中的云端会话，再次启动不再自动恢复
    await clickByText(s, "云端老板");
    await sleep(500);
    const openedMenu = await clickByText(s, "退出登录");
    if (!openedMenu) throw new Error("未找到退出登录菜单");
    await waitFor(async () => {
      const ok = await s.eval(`
        (() => {
          const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
          if (!document.body.innerText.includes('退出后将返回当前使用模式的登录入口')) return false;
          const buttons = [...document.querySelectorAll('button')]
            .filter(visible)
            .filter((b) => (b.innerText || '').includes('退出登录'));
          const target = buttons[buttons.length - 1];
          if (!target) return false;
          target.click();
          return true;
        })()
      `);
      return ok;
    }, 6000, 300).catch(async () => {
      const txt = await s.eval("document.body.innerText.slice(-400)");
      throw new Error("未找到退出确认按钮；页面文本：" + txt);
    });
    await waitPath(s, (p) => p === "/cloud" || p === "/cloud/", "退出后返回云端入口");
    await sleep(600);
    const afterLogout = await s.eval(`(async () => {
      const res = await window.desktop.cloudSession.load().catch(() => ({ ok: false }));
      return {
        mode: localStorage.getItem("petera.desktop.mode"),
        hasCloudToken: Boolean(sessionStorage.getItem("pm.cloud.token")),
        persisted: res?.ok === true,
      };
    })()`);
    check(
      "云端退出登录清除持久化会话",
      afterLogout.mode === null && !afterLogout.hasCloudToken && !afterLogout.persisted,
      JSON.stringify(afterLogout)
    );
    await stopApp(app.child, s);

    app = await launch(9359, dirA);
    s = app.session;
    await waitPath(s, (p) => p === "/start" || p === "/start/", "退出后重启回到使用模式入口页");
    check("退出后重启不再自动恢复云端登录（回到使用方式入口）", true);
    await stopApp(app.child, s);

    // ================= B. 本机使用绑定 =================
    console.log("\n[B] 桌面端「本机使用」绑定（D-10）");
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "petera-delocal-"));
    dirs.push(dirB);
    app = await launch(9356, dirB);
    s = app.session;
    await goLocalEntry(s);
    await registerOnCloud(s, {
      phone: phoneB,
      name: "本机老板",
      storeName: storeB,
      password,
      submitText: "注册并开启本机模式",
    });
    const pgUserB = psql(`SELECT id FROM "User" WHERE phone='${phoneB}'`);
    const pgStoreB = psql(`SELECT id FROM "Store" WHERE name='${storeB}'`);
    check("本机使用前：云端账号已在 PG", Boolean(pgUserB && pgStoreB));
    check("本机模式入口首次启用自动绑定，未出现「选择使用模式」", true);

    const state = await s.eval(`(async () => {
      const token = localStorage.getItem("pm.token") || "";
      const res = await window.desktop.api.invoke("auth:getSession", { args: {}, token });
      const status = await window.desktop.credential.status();
      const loaded = await window.desktop.credential.load();
      return {
        mode: localStorage.getItem("petera.desktop.mode"),
        cloudToken: sessionStorage.getItem("pm.cloud.token"),
        hasToken: token.length > 0,
        session: res,
        status,
        loaded,
      };
    })()`);
    check("本机模式标记与本地 token 就绪", state.mode === "LOCAL" && state.hasToken && !state.cloudToken);
    check(
      "本地会话（IPC verifyToken）绑定云端门店",
      state.session?.ok === true &&
        state.session?.user?.storeId === pgStoreB &&
        state.session?.user?.mode === "LOCAL",
      JSON.stringify(state.session)
    );
    check(
      "safeStorage 离线凭据已签发并绑定 (userId, storeId)",
      state.status?.available === true &&
        state.status?.bound?.userId === pgUserB &&
        state.status?.bound?.storeId === pgStoreB &&
        state.loaded?.ok === true &&
        state.loaded?.credential?.storeId === pgStoreB,
      JSON.stringify({ status: state.status, loadedOk: state.loaded?.ok })
    );
    const cfgB = JSON.parse(fs.readFileSync(path.join(dirB, "config.json"), "utf8"));
    check(
      "config.json localBinding 持久化",
      cfgB.localBinding?.userId === pgUserB && cfgB.localBinding?.storeId === pgStoreB,
      JSON.stringify(cfgB.localBinding)
    );
    const localSettings = await readLocalDb(
      dirB,
      'SELECT "storeId", "storeName" FROM "StoreSettings"'
    );
    check(
      "本机 SQLite 已绑定云端租户（StoreSettings.storeId）",
      localSettings.length === 1 &&
        localSettings[0].storeId === pgStoreB &&
        localSettings[0].storeName === storeB,
      JSON.stringify(localSettings)
    );
    const localUsers = await readLocalDb(dirB, 'SELECT count(*) AS c FROM "User" WHERE phone = ?', [phoneB]);
    check("本机 SQLite 镜像最小身份行", Number(localUsers[0].c) === 1);
    const localSessions = await readLocalDb(
      dirB,
      `SELECT count(*) AS c FROM "Session" WHERE "storeId" = ? AND mode = 'LOCAL'`,
      [pgStoreB]
    );
    check("本机长期会话已写入", Number(localSessions[0].c) === 1);

    await openStoreSettings(s);
    await waitStoreNameInput(s, storeB);
    check("本机模式设置页显示云端门店名（绑定租户生效）", true);
    await stopApp(app.child, s);

    // 重启验证：本机模式免登录恢复（数据不依赖云端）
    app = await launch(9357, dirB);
    s = app.session;
    await waitPath(s, (p) => p === "/" || p.startsWith("/pos"), "重启后直接进入本机业务页");
    await sleep(800);
    const restartState = await s.eval(`(async () => {
      const token = localStorage.getItem("pm.token") || "";
      const loaded = await window.desktop.credential.load().catch((e) => ({ ok: false, error: String(e) }));
      return {
        mode: localStorage.getItem("petera.desktop.mode"),
        hasToken: token.length > 0,
        credOk: loaded.ok === true,
      };
    })()`);
    check(
      "重启后保持本机模式免登录恢复，离线凭据可解密",
      restartState.mode === "LOCAL" && restartState.hasToken && restartState.credOk,
      JSON.stringify(restartState)
    );
    await openStoreSettings(s);
    await waitStoreNameInput(s, storeB);
    check("重启后本机设置数据仍可读", true);
    await stopApp(app.child, s);
  } finally {
    try {
      serverChild?.kill();
    } catch {
      /* ignore */
    }
    // 清理本机临时目录与云端测试数据
    for (const d of dirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    for (const phone of [phoneA, phoneB]) {
      try {
        psql(`
          DO $$
          DECLARE sid text; uid text;
          BEGIN
            SELECT id INTO uid FROM "User" WHERE phone='${phone}';
            IF uid IS NOT NULL THEN
              SELECT "storeId" INTO sid FROM "StoreMember" WHERE "userId"=uid LIMIT 1;
              IF sid IS NOT NULL THEN
                DELETE FROM "StoreSettings" WHERE "storeId"=sid;
                DELETE FROM "AuditLog" WHERE "storeId"=sid;
                DELETE FROM "Member" WHERE "storeId"=sid;
                DELETE FROM "StoreMember" WHERE "storeId"=sid;
              END IF;
              DELETE FROM "StoreMember" WHERE "userId"=uid;
              DELETE FROM "Session" WHERE "userId"=uid;
              DELETE FROM "Account" WHERE "userId"=uid;
              DELETE FROM "User" WHERE id=uid;
              IF sid IS NOT NULL THEN DELETE FROM "Store" WHERE id=sid; END IF;
            END IF;
            DELETE FROM "SmsCode" WHERE phone='${phone}';
          END $$;
        `);
      } catch (e) {
        console.warn(`清理云端测试数据失败（${phone}）：`, e.message);
      }
    }
  }

  console.log(`\n桌面端云端模式真实 Electron 验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
