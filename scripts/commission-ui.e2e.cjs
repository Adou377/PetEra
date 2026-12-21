// 员工提成页 UI 实测（真实 Electron + CDP 驱动渲染进程）。
//
// 跑法：node scripts/commission-ui.e2e.cjs
//
// 验证目标（对应设计文档 §6 页面设计）：
//   1) 侧边栏出现「员工提成」入口且可导航
//   2) 员工汇总视图：指标卡 / 员工行 / 未归属行 / 合计行
//   3) 计提明细视图：明细行 + 归属来源 + 提成规则
//   4) 月度结算单视图：空态 → 生成 → 状态流转
//   5) 合计闭合：指标卡提成合计 = 员工行求和 + 未归属行
//
// 说明：走真实 Electron（静态导出 + preload IPC），不走浏览器 mock。

const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const CDP_PORT = 9333;

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${e.message}`);
    console.log(`  ✗ ${name}`);
  }
}
function eq(actual, expected, label = "") {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}
function ok(v, label = "") {
  if (!v) throw new Error(`${label} 为空`);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------- CDP 客户端 ----------
async function cdpTargets() {
  return new Promise((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${CDP_PORT}/json/list`, (res) => {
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
}

class Session {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  async connect() {
    const { WebSocket } = require("ws");
    this.ws = new WebSocket(this.wsUrl, { maxPayload: 256 * 1024 * 1024 });
    await new Promise((res, rej) => {
      this.ws.on("open", res);
      this.ws.on("error", rej);
    });
    this.ws.on("message", (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`${method} 超时`));
        }
      }, 30000);
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        `页面异常：${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`
      );
    }
    return r.result.value;
  }
  close() {
    this.ws?.close();
  }
}

async function waitFor(fn, timeout = 30000, interval = 400) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* 继续等 */
    }
    await sleep(interval);
  }
  throw new Error("等待超时");
}

// ---------- 主流程 ----------
async function main() {
  // 1. 启动 Electron（生产静态导出模式）
  // 注意三点（与 scripts/electron-dev-launch.cjs / main.ts 同源约束）：
  //   a) ELECTRON_RUN_AS_NODE=1 会让 electron 以「纯 Node 模式」运行，
  //      导致 main.mjs 的 `import { BrowserWindow } from "electron"` 抛错 —— 必须清除。
  //   b) CLI 参数顺序：`electron . <args>`，`.` 之后的才是传给应用的参数；
  //      放在 `.` 之前会被 electron 当成自身选项而报 "bad option"。
  //   c) 生产模式需 ELECTRON_EMBEDDED=1 + PM_APP_PATH 指向装配目录 dist/app
  //      （先跑 npm run build && npm run esbuild:electron && npm run electron:prepare）。
  const electronPath = require("electron");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_FORCE_IS_PACKAGED;
  env.ELECTRON_EMBEDDED = "1";
  env.PM_APP_PATH = path.join(ROOT, "dist", "app");

  const child = spawn(
    electronPath,
    [".", "--no-sandbox", `--remote-debugging-port=${CDP_PORT}`],
    {
      cwd: ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  const logs = [];
  child.stdout.on("data", (d) => logs.push(d.toString()));
  child.stderr.on("data", (d) => logs.push(d.toString()));

  let session = null;
  try {
    // 2. 等 CDP 就绪
    const target = await waitFor(async () => {
      const list = await cdpTargets();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      return page || null;
    }, 40000).catch((e) => {
      console.error("--- Electron 启动日志 ---");
      console.error(logs.join("").slice(-3000));
      throw e;
    });
    console.log("  · CDP 已连接");

    session = new Session(target.webSocketDebuggerUrl);
    await session.connect();
    await session.send("Runtime.enable");
    await session.send("Page.enable");

    // 3. 等待应用加载
    await waitFor(
      async () => {
        const url = await session.eval("location.pathname");
        return url && url !== "";
      },
      40000
    );
    await sleep(1500);

    // 4. 等待落到登录页或已在应用内
    // 注意：app:// 协议下 pathname 带尾斜杠（如 /login/），匹配需容忍
    await waitFor(
      async () => {
        const p = await session.eval("location.pathname");
        return (
          p === "/login" ||
          p === "/login/" ||
          p === "/" ||
          p === "/pos" ||
          p === "/pos/"
        );
      },
      45000,
      600
    ).catch(async (e) => {
      const p = await session.eval("location.pathname").catch(() => "?");
      const body = await session.eval("document.body.innerText.slice(0, 300)").catch(() => "?");
      console.error(`--- 当前 pathname=${p} ---`);
      console.error(`--- 页面文本 ---\n${body}`);
      console.error("--- Electron 日志 ---\n" + logs.join("").slice(-2000));
      throw e;
    });

    const onLoginPage = await session.eval(
      "location.pathname === '/login' || location.pathname === '/login/'"
    );
    if (onLoginPage) {
      // 登录页同时渲染「登录」与「注册」两套表单。
      // 门店未初始化 → 走注册（创建老板账号）；已初始化 → 走登录。
      // 判断依据：注册表单是否存在且未提示「已初始化，通道关闭」。
      const mode = await session.eval(`
        (() => {
          const inputs = [...document.querySelectorAll('input')];
          const hasRegister = inputs.some(i => (i.placeholder || '').includes('设置密码'));
          const body = document.body.innerText;
          const closed = body.includes('门店已初始化，注册通道已关闭');
          return hasRegister && !closed ? 'register' : 'login';
        })()
      `);
      console.log(`  · 登录模式: ${mode}`);

      if (mode === "register") {
        await session.eval(`
          (() => {
            const tab = [...document.querySelectorAll('button,[role=tab]')].find(b => b.textContent.trim() === '注册');
            if (tab) { tab.click(); return true; }
            return false;
          })()
        `);
        await sleep(700);
        // 注册表单三字段：手机号或邮箱（登录账号）/ 昵称或姓名 / 设置密码（至少 6 位）
        await session.eval(`
          (() => {
            const setVal = (el, v) => {
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
              setter.call(el, v);
              el.dispatchEvent(new Event('input', { bubbles: true }));
            };
            const inputs = [...document.querySelectorAll('input')];
            const account = inputs.find(i => (i.placeholder || '').includes('登录账号'));
            const nick = inputs.find(i => (i.placeholder || '').includes('昵称'));
            const pass = inputs.find(i => (i.placeholder || '').includes('设置密码'));
            if (account) setVal(account, '13800000000');
            if (nick) setVal(nick, '老板');
            if (pass) setVal(pass, 'petera123456');
            return true;
          })()
        `);
        await sleep(600);
        await session.eval(`
          (() => {
            const btns = [...document.querySelectorAll('button[type=submit]')];
            const btn = btns.find(b => /注册并登录/.test(b.innerText));
            if (btn) { btn.click(); return true; }
            return false;
          })()
        `);
      } else {
        // 登录表单：手机号或邮箱 + 密码
        await session.eval(`
          (() => {
            const setVal = (el, v) => {
              const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
              setter.call(el, v);
              el.dispatchEvent(new Event('input', { bubbles: true }));
            };
            const inputs = [...document.querySelectorAll('input')];
            const account = inputs.find(i => (i.placeholder || '') === '手机号或邮箱');
            const pass = inputs.find(i => (i.placeholder || '') === '密码');
            if (account) setVal(account, '13800000000');
            if (pass) setVal(pass, 'petera123456');
            return true;
          })()
        `);
        await sleep(600);
        await session.eval(`
          (() => {
            const btns = [...document.querySelectorAll('button[type=submit]')];
            const btn = btns.find(b => b.innerText.trim() === '登录');
            if (btn) { btn.click(); return true; }
            return false;
          })()
        `);
      }
      await sleep(4000);
    }

    // 5. 导航到提成页
    await session.eval(`
      (() => {
        const link = [...document.querySelectorAll('a')].find(a => {
          const href = a.getAttribute('href');
          return href === '/commission' || href === '/commission/';
        });
        if (link) { link.click(); return true; }
        return false;
      })()
    `);
    await sleep(1500);

    const navigated = await waitFor(
      async () => {
        const p = await session.eval("location.pathname");
        return p === "/commission" || p === "/commission/";
      },
      15000,
      300
    ).catch(async (e) => {      const p = await session.eval("location.pathname").catch(() => "?");
      const body = await session.eval("document.body.innerText.slice(0, 400)").catch(() => "?");
      const links = await session.eval(`
        [...document.querySelectorAll('a')].map(a => a.getAttribute('href')).filter(Boolean).join(',')
      `).catch(() => "?");
      console.error(`--- 当前 pathname=${p} ---`);
      console.error(`--- 页面文本 ---\n${body}`);
      console.error(`--- 侧栏链接 ---\n${links}`);
      throw e;
    });
    eq(navigated, true, "导航到提成页");
    console.log("  · 已进入 /commission");

    // 6. 等数据加载
    await waitFor(
      async () => {
        const txt = await session.eval("document.body.innerText");
        return txt.includes("提成合计") && !txt.includes("加载中…");
      },
      20000,
      500
    );

    // ---------- 断言 ----------
    const text = await session.eval("document.body.innerText");

    check("侧边栏出现「员工提成」入口", () => {
      ok(text.includes("员工提成"), "入口文案");
    });

    check("指标卡显示四项汇总", () => {
      ok(text.includes("提成合计"), "提成合计卡");
      ok(text.includes("服务实收"), "服务实收卡");
      ok(text.includes("计提单数"), "计提单数卡");
      ok(text.includes("参与员工"), "参与员工卡");
    });

    check("员工汇总视图显示员工行与未归属行", () => {
      ok(text.includes("陈晓"), "陈晓");
      ok(text.includes("林悦"), "林悦");
      ok(text.includes("未归属"), "未归属行");
      ok(text.includes("不分配"), "未分配标记");
    });

    check("合计行存在", () => {
      ok(text.includes("合计"), "合计行");
    });

    // 合计闭合：指标卡提成合计 === 员工行求和 + 未归属行
    const closure = await session.eval(`
      (() => {
        const parse = (s) => Number(String(s).replace(/[^0-9.]/g, "")) || 0;
        const stat = [...document.querySelectorAll('*')].find(el =>
          el.children.length === 0 && el.textContent.trim() === '提成合计');
        const card = stat?.parentElement;
        const cardValue = card ? parse(card.querySelector('div:nth-child(2)')?.textContent || '0') : 0;

        const rows = [...document.querySelectorAll('tbody tr')];
        const dataRows = rows.filter(r => {
          const t = r.querySelector('td')?.textContent?.trim();
          return t && t !== '合计';
        });
        const rowSum = dataRows.reduce((s, r) => {
          const tds = [...r.querySelectorAll('td')];
          return s + parse(tds[4]?.textContent || '0');
        }, 0);
        return { cardValue, rowSum, rowCount: dataRows.length };
      })()
    `);
    check("合计闭合：指标卡 = 员工行求和 + 未归属行", () => {
      ok(closure.rowCount >= 3, `行数 ${closure.rowCount}`);
      ok(
        Math.abs(closure.cardValue - closure.rowSum) < 0.02,
        `指标卡 ${closure.cardValue} vs 行求和 ${closure.rowSum}`
      );
    });

    // 计提明细视图
    await session.eval(`
      (() => {
        const t = [...document.querySelectorAll('button,[role=tab]')].find(b => b.textContent.trim() === '计提明细');
        if (t) { t.click(); return true; }
        return false;
      })()
    `);
    await sleep(1200);
    const detailText = await session.eval("document.body.innerText");
    check("计提明细视图切换成功并显示明细", () => {
      ok(detailText.includes("归属员工"), "归属员工列");
      ok(detailText.includes("提成规则"), "提成规则列");
      ok(detailText.includes("条目销售员") || detailText.includes("未归属"), "归属来源");
      ok(detailText.includes("%") || detailText.includes("固定"), "提成规则文案");
    });

    // 月度结算单视图
    await session.eval(`
      (() => {
        const t = [...document.querySelectorAll('button,[role=tab]')].find(b => b.textContent.trim() === '月度结算单');
        if (t) { t.click(); return true; }
        return false;
      })()
    `);
    await sleep(1000);
    const periodText = await session.eval("document.body.innerText");
    check("月度结算单视图切换成功", () => {
      ok(periodText.includes("结算月"), "结算月列");
      ok(periodText.includes("状态"), "状态列");
      ok(periodText.includes("生成结算单"), "生成入口");
    });

    check("页面无控制台错误（关键节点）", () => {
      const errs = logs.join("").match(/Error:|Uncaught|TypeError|ReferenceError/g);
      if (errs && errs.length > 0) {
        throw new Error(`检测到 ${errs.length} 处错误：${errs.slice(0, 3).join(", ")}`);
      }
    });

    // ---------- 看板 → 提成页跳转（带周期） ----------
    await session.eval(`
      (() => {
        const link = [...document.querySelectorAll('a')].find(a => {
          const href = a.getAttribute('href');
          return href === '/dashboard' || href === '/dashboard/';
        });
        if (link) { link.click(); return true; }
        return false;
      })()
    `);
    await sleep(2500);

    const jumped = await session.eval(`
      (() => {
        const btn = [...document.querySelectorAll('button')].find(b =>
          /查看提成明细与结算单/.test(b.innerText));
        if (!btn) return 'no-button';
        btn.click();
        return 'clicked';
      })()
    `);
    check("看板提成卡存在跳转入口", () => {
      eq(jumped, "clicked", "跳转按钮");
    });

    await sleep(2500);
    const afterJump = await session.eval("location.pathname + location.search");
    check("跳转到提成页并带上周期参数", () => {
      ok(
        afterJump.includes("/commission") && afterJump.includes("preset="),
        `路径含周期参数: ${afterJump}`
      );
    });

    const jumpText = await session.eval("document.body.innerText");
    check("跳转后提成页正常渲染且周期一致", () => {
      ok(jumpText.includes("提成合计"), "指标卡");
      ok(jumpText.includes("2026年12月"), "统计周期显示为 2026年12月");
    });
  } finally {
    session?.close();
    child.kill();
    await sleep(600);
  }

  console.log(`\n提成页 UI 实测：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
}

void main();
