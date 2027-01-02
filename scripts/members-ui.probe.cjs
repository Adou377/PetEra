// 临时探针：会员中心 UI（铭牌 v2 + 卡片 v3.1）真实 Electron + CDP 实测。
// 用完即删（不留存到仓库）。

const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.resolve(__dirname, "..");
const CDP_PORT = 9391;
let ISO = path.join(ROOT, ".tmp-members-probe");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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
        `页面异常：${
          r.exceptionDetails.exception?.description || r.exceptionDetails.text
        }`
      );
    }
    return r.result.value;
  }
  async screenshot(file) {
    const shot = await this.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
    });
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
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
      /* retry */
    }
    await sleep(interval);
  }
  throw new Error("等待超时");
}

// ---------- 准备隔离目录 + 数据库副本 ----------
async function prepareDb(sixLevels) {
  // 每次运行用全新临时目录（避免依赖 rmSync 清理旧目录：沙箱/权限环境可能拦截批量删除）
  const { mkdtempSync } = require("node:fs");
  const { tmpdir } = require("node:os");
  ISO = mkdtempSync(path.join(tmpdir(), "petera-members-probe-"));
  fs.mkdirSync(ISO, { recursive: true });
  const dbPath = path.join(ISO, "petmanager.db");
  fs.copyFileSync(path.join(ROOT, "prisma", "dev.db"), dbPath);

  const { createClient } = require("@libsql/client");
  const c = createClient({ url: `file:${dbPath.replace(/\\/g, "/")}` });
  // 极端金额：给列表第一位会员加 9999 万
  const top = await c.execute(
    "select id from Member order by createdAt desc limit 3"
  );
  const ids = top.rows.map((r) => r.id);
  await c.execute({
    sql: "update Member set balance = 99999999.99 where id = ?",
    args: [ids[0]],
  });
  // 第二位：制造已过期异常标（EXPIRED）
  await c.execute({
    sql: "update Member set memberExpiresAt = '2020-01-01T00:00:00.000Z' where id = ?",
    args: [ids[1]],
  });
  // 第三位：制造已暂停异常标（余额 0 + 有效期未过）
  await c.execute({
    sql: "update Member set balance = 0, memberExpiresAt = '2099-01-01T00:00:00.000Z' where id = ?",
    args: [ids[2]],
  });
  if (sixLevels) {
    const row = await c.execute(
      "select memberLevelConfig from StoreSettings where id = 1"
    );
    const cfg = JSON.parse(row.rows[0].memberLevelConfig);
    cfg.push({
      key: "LV_PROBE6",
      label: "黑钻会员",
      rechargeThreshold: 2000000,
      renewThreshold: 2000000,
      serviceDiscount: 0.75,
      productDiscount: 0.8,
      boardingDiscount: 0.8,
    });
    await c.execute({
      sql: "update StoreSettings set memberLevelConfig = ? where id = 1",
      args: [JSON.stringify(cfg)],
    });
  }
  // P1 租户过滤：本机模式无云端绑定时固定租户 local-store（tenant-db.ts LOCAL_STORE_ID）。
  // dev.db 历史数据的 storeId 是测试云店 ID，不归一会话查询全被租户条件滤空（member:list 返回 0）。
  const tables = await c.execute(
    "select name from sqlite_master where type='table'"
  );
  for (const t of tables.rows) {
    const name = String(t.name);
    if (name.startsWith("_prisma") || name.startsWith("sqlite_")) continue;
    const info = await c.execute(`pragma table_info("${name}")`);
    if (info.rows.some((r) => r.name === "storeId")) {
      await c.execute(
        `update "${name}" set storeId = 'local-store' where storeId is null or storeId <> 'local-store'`
      );
    }
  }
  c.close();
  return ids;
}

// ---------- 启动 ----------
async function launch() {
  const electronPath = require("electron");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_FORCE_IS_PACKAGED;
  env.ELECTRON_EMBEDDED = "1";
  env.PM_APP_PATH = path.join(ROOT, "dist", "app");
  env.PM_USER_DATA = ISO;

  const child = spawn(
    electronPath,
    [
      ".",
      "--no-sandbox",
      `--remote-debugging-port=${CDP_PORT}`,
      ...(process.env.PROBE_DSF ? [`--force-device-scale-factor=${process.env.PROBE_DSF}`] : []),
    ],
    { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] }
  );
  const logs = [];
  child.stdout.on("data", (d) => logs.push(d.toString()));
  child.stderr.on("data", (d) => logs.push(d.toString()));

  const target = await waitFor(async () => {
    const list = await cdpTargets();
    return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || null;
  }, 60000).catch((e) => {
    console.error(logs.join("").slice(-3000));
    throw e;
  });

  const session = new Session(target.webSocketDebuggerUrl);
  await session.connect();
  await session.send("Runtime.enable");
  await session.send("Page.enable");
  return { session, child, logs };
}

async function login(session, logs = []) {
  await waitFor(async () => {
    const p = await session.eval("location.pathname");
    return !!p;
  }, 40000);
  await sleep(1500);
  // 本地账号密码登录 UI 已随云端身份校验升级删除（2026-12-31），后端 auth:signIn 信道保留。
  // 探针经 preload IPC 直接签发本地会话并注入 token，绕过入口 UI（隔离库 dev.db 自带种子账号）。
  const signed = await session.eval(`
    (async () => {
      try {
        const res = await window.desktop.api.invoke("auth:signIn", {
          args: { username: "18888888888", password: "123456" },
          token: "",
        });
        if (!res || !res.ok || !res.token) {
          return { ok: false, error: (res && res.error) || "无 token 返回" };
        }
        localStorage.setItem("pm.token", res.token);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
      }
    })()
  `);
  if (!signed || !signed.ok) {
    throw new Error(`IPC 本地登录失败：${(signed && signed.error) || JSON.stringify(signed)}`);
  }
  // 重载触发会话恢复（localStorage pm.token → auth:getSession），守卫放行进入业务页
  await session.send("Page.reload");
  await waitFor(
    async () => {
      const p = await session.eval("location.pathname");
      return (
        p &&
        p !== "/start" &&
        p !== "/start/" &&
        p !== "/login" &&
        p !== "/login/"
      );
    },
    45000,
    600
  ).catch(async (e) => {
    const p = await session.eval("location.pathname").catch(() => "?");
    console.error("· 登录后等待路径超时，当前:", p);
    console.error(logs.join("").slice(-3000));
    throw e;
  });
}

async function gotoMembers(session) {
  await session.eval("window.location.assign('/members'); true");
  await waitFor(
    async () => {
      const p = await session.eval("location.pathname");
      return p === "/members" || p === "/members/";
    },
    30000,
    500
  );
  await waitFor(
    async () => {
      const n = await session.eval(
        "document.querySelectorAll('button[data-member-index]').length"
      );
      return n > 0;
    },
    30000,
    500
  ).catch(async (e) => {
    const text = await session.eval("document.body.innerText.slice(0, 600)").catch(() => "?");
    console.error("· 会员行等待超时，页面文本：\n" + text);
    const ipc = await session.eval(`
      (async () => {
        try {
          const res = await window.desktop.api.invoke("member:list", {
            args: {},
            token: localStorage.getItem("pm.token") || "",
          });
          const n = Array.isArray(res) ? res.length : "非数组";
          return "返回 " + n + " 条" + (Array.isArray(res) && res[0] ? "，首条: " + res[0].name : "");
        } catch (e2) {
          return "IPC 错误: " + (e2 && e2.message ? e2.message : String(e2));
        }
      })()
    `).catch((e2) => "eval 失败: " + e2.message);
    console.error("· member:list 直查 → " + ipc);
    throw e;
  });
  await session.eval("document.fonts ? document.fonts.ready.then(()=>true) : true");
  await sleep(800);
}

// ---------- 页面内测量脚本 ----------
const MEASURE = `
(() => {
  const round = (n) => Math.round(n * 100) / 100;
  const rel = (el, card) => {
    if (!el) return null;
    const a = el.getBoundingClientRect();
    const b = card.getBoundingClientRect();
    return {
      top: round(a.top - b.top),
      bottom: round(a.bottom - b.top),
      left: round(a.left - b.left),
      right: round(a.right - b.right),
      width: round(a.width),
      height: round(a.height),
    };
  };
  const cards = [...document.querySelectorAll('button[data-member-index]')];
  const rows = [];
  for (const card of cards.slice(0, 8)) {
    const plaque = card.querySelector('.lv-plaque');
    const band = card.querySelector('[data-card-slot="band"]');
    const cs = band ? getComputedStyle(band) : null;
    const balance = card.querySelector('[data-card-field="balance"]');
    const discount = card.querySelector('[data-card-field="discount"]');
    const expires = card.querySelector('[data-card-field="expires"]');
    const badge = [...card.querySelectorAll('[data-slot],span')].find((el) =>
      /已到期|已暂停|权益/.test(el.textContent || '') && el.children.length === 0
    );
    rows.push({
      name: (card.querySelector('span') || {}).textContent || '',
      cardHeight: round(card.getBoundingClientRect().height),
      cardWidth: round(card.getBoundingClientRect().width),
      plaque: rel(plaque, card),
      header: rel(card.querySelector('[data-card-slot="header"]'), card),
      markers: rel(card.querySelector('[data-card-slot="markers"]'), card),
      divider: rel(card.querySelector('[data-card-slot="divider"]'), card),
      band: rel(band, card),
      label: rel(card.querySelector('[data-card-label="balance"]'), card),
      value: rel(balance, card),
      gridCols: cs ? cs.gridTemplateColumns : null,
      gridRows: cs ? cs.gridTemplateRows : null,
      balanceText: balance ? balance.textContent : null,
      balanceFont: balance ? getComputedStyle(balance).fontSize : null,
      balanceScroll: balance ? { sw: balance.scrollWidth, cw: balance.clientWidth } : null,
      balanceOverflow: balance ? getComputedStyle(balance).textOverflow : null,
      discountRight: discount ? round(discount.getBoundingClientRect().right) : null,
      expiresRight: expires ? round(expires.getBoundingClientRect().right) : null,
      expiresText: expires ? expires.textContent : null,
      hasStatusBadge: Boolean(badge),
      plaqueLabel: plaque ? (plaque.querySelector('span') || {}).textContent : null,
      plaqueOrdinal: plaque ? (plaque.textContent || '') : null,
      plaqueStyle: plaque ? {
        bg: getComputedStyle(plaque).backgroundColor,
        color: getComputedStyle(plaque).color,
        faceBg: getComputedStyle(plaque, '::before').backgroundColor,
        clip: getComputedStyle(plaque).clipPath,
      } : null,
    });
  }
  // 手机号可见性
  const phoneProbe = [];
  for (const card of cards.slice(0, 3)) {
    const desc = card.getAttribute('aria-describedby') || '';
    const ids = desc.split(/\\s+/).filter(Boolean);
    const phoneId = ids.find((i) => i.endsWith('-phone'));
    const phoneEl = phoneId ? document.getElementById(phoneId) : null;
    phoneProbe.push({
      describedByIds: ids,
      phoneExists: Boolean(phoneEl),
      phonePosition: phoneEl ? getComputedStyle(phoneEl).position : null,
      phoneRect: phoneEl ? { w: phoneEl.getBoundingClientRect().width, h: phoneEl.getBoundingClientRect().height } : null,
      phoneText: phoneEl ? phoneEl.textContent : null,
      visibleTextHasPhone: card.innerText.includes((phoneEl || {}).textContent || '\\u0000'),
      cardInnerText: card.innerText.replace(/\\n/g, ' | '),
    });
  }
  // 铭牌对比度（漆面 vs 铭文）
  function parseColor(c) {
    const m = String(c).match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const parts = m[1].split(',').map((s) => parseFloat(s.trim()));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  }
  function lum(c) {
    const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }
  function over(fg, bg) {
    if (fg.a >= 1) return fg;
    return { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
  }
  function ratio(a, b) {
    const l1 = lum(a), l2 = lum(b);
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }
  const contrast = [];
  const seen = new Set();
  for (const card of cards.slice(0, 10)) {
    const plaque = card.querySelector('.lv-plaque');
    if (!plaque) continue;
    const face = parseColor(getComputedStyle(plaque, '::before').backgroundColor);
    const fg = parseColor(getComputedStyle(plaque).color);
    const frame = parseColor(getComputedStyle(plaque).backgroundColor);
    const key = (plaque.textContent || '') + '|' + getComputedStyle(plaque).color;
    if (seen.has(key)) continue;
    seen.add(key);
    contrast.push({
      label: plaque.textContent,
      text: getComputedStyle(plaque).color,
      face: getComputedStyle(plaque, '::before').backgroundColor,
      frame: getComputedStyle(plaque).backgroundColor,
      textVsFace: face && fg ? Math.round(ratio(over(fg, face), face) * 100) / 100 : null,
      frameVsFace: face && frame ? Math.round(ratio(over(frame, face), face) * 100) / 100 : null,
    });
  }
  // 数据文字对比度（对卡片背景）
  const cardBg = parseColor(getComputedStyle(cards[0]).backgroundColor);
  const dataContrast = [];
  for (const sel of ['[data-card-label="balance"]', '[data-card-field="balance"]', '[data-card-field="discount"]', '[data-card-field="expires"]']) {
    const el = cards[0] && cards[0].querySelector(sel);
    if (!el) continue;
    const fg = parseColor(getComputedStyle(el).color);
    dataContrast.push({
      sel,
      color: getComputedStyle(el).color,
      size: getComputedStyle(el).fontSize,
      ratio: fg && cardBg ? Math.round(ratio(over(fg, cardBg), cardBg) * 100) / 100 : null,
    });
  }
  return {
    cardCount: cards.length,
    theme: document.documentElement.className,
    diag: (() => {
      const card = cards[0];
      const value = card.querySelector('[data-card-field="balance"]');
      const band = card.querySelector('[data-card-slot="band"]');
      const cs = getComputedStyle(card);
      const vs = getComputedStyle(value);
      return {
        cardClass: card.className,
        cardBorderTop: cs.borderTopWidth,
        cardBorderBottom: cs.borderBottomWidth,
        cardPaddingTop: cs.paddingTop,
        cardPaddingBottom: cs.paddingBottom,
        cardPaddingLeft: cs.paddingLeft,
        cardBorderRadius: cs.borderRadius,
        cardOffsetHeight: card.offsetHeight,
        cardRectHeight: card.getBoundingClientRect().height,
        htmlLineHeight: getComputedStyle(document.documentElement).lineHeight,
        bodyLineHeight: getComputedStyle(document.body).lineHeight,
        valueClass: value.className,
        valueLineHeight: vs.lineHeight,
        valueFontSize: vs.fontSize,
        valueHeight: value.getBoundingClientRect().height,
        valueDisplay: vs.display,
        bandAlignItems: getComputedStyle(band).alignItems,
        bandLineHeight: getComputedStyle(band).lineHeight,
        bandTemplateRows: getComputedStyle(band).gridTemplateRows,
      };
    })(),
    rows,
    phoneProbe,
    contrast,
    dataContrast,
    docScrollW: document.documentElement.scrollWidth,
    docClientW: document.documentElement.clientWidth,
  };
})()
`;

async function setTheme(session, mode) {
  await session.eval(`
    (() => {
      const raw = localStorage.getItem('petera.theme');
      let snap = null;
      try { snap = raw ? JSON.parse(raw) : null; } catch { snap = null; }
      if (!snap) snap = { hue: 25, chroma: 0.13 };
      snap.mode = '${mode}';
      localStorage.setItem('petera.theme', JSON.stringify(snap));
      return true;
    })()
  `);
  await session.send("Page.reload");
  await waitFor(
    async () => {
      const p = await session.eval("location.pathname");
      return p === "/members" || p === "/members/";
    },
    30000,
    500
  );
  await waitFor(
    async () => {
      const n = await session.eval(
        "document.querySelectorAll('button[data-member-index]').length"
      );
      return n > 0;
    },
    30000,
    500
  );
  await session.send("Emulation.setDeviceMetricsOverride", {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await session.eval("document.fonts ? document.fonts.ready.then(()=>true) : true");
  await sleep(1200);
}

async function main() {
  const mode = process.argv[2] || "five";
  const sixLevels = mode === "six";
  const ids = await prepareDb(sixLevels);
  console.log("· 隔离库已准备，前 3 位会员 id:", ids.join(", "));

  const { session, child, logs } = await launch();
  const shotDir = path.join(ROOT, ".tmp-members-probe");
  try {
    await login(session, logs);
    console.log("· 已登录");
    await gotoMembers(session);

    // 浅色主题 + 强制 5 列（宽视口）
    await setTheme(session, "light");
    const report = await session.eval(MEASURE);
    fs.writeFileSync(
      path.join(shotDir, `report-${mode}-light.json`),
      JSON.stringify(report, null, 2)
    );
    console.log("=== 浅色报告 ===");
    console.log(JSON.stringify(report, null, 2).slice(0, 16000));
    await session.screenshot(path.join(shotDir, `members-${mode}-light.png`));

    // 深色主题
    await setTheme(session, "dark");
    const darkReport = await session.eval(MEASURE);
    fs.writeFileSync(
      path.join(shotDir, `report-${mode}-dark.json`),
      JSON.stringify(darkReport, null, 2)
    );
    console.log("=== 深色报告（摘要） ===");
    console.log(
      JSON.stringify(
        {
          theme: darkReport.theme,
          cardCount: darkReport.cardCount,
          contrast: darkReport.contrast,
          dataContrast: darkReport.dataContrast,
          firstRow: darkReport.rows[0],
        },
        null,
        2
      )
    );
    await session.screenshot(path.join(shotDir, `members-${mode}-dark.png`));

    // 等级配置变更事件：验证列表刷新（改库 + 派发事件）
    if (!sixLevels) {
      const { createClient } = require("@libsql/client");
      const c = createClient({
        url: `file:${path.join(ISO, "petmanager.db").replace(/\\/g, "/")}`,
      });
      const row = await c.execute(
        "select memberLevelConfig from StoreSettings where id = 1"
      );
      const cfg = JSON.parse(row.rows[0].memberLevelConfig);
      // 注意：列表按 createdAt desc + 虚拟滚动，低频等级可能不在渲染视口内。
      // 因此改「列表第一位会员」所属等级的标签，并按该 key 定位铭牌（首卡必然已渲染）。
      const firstLevelRow = await c.execute(
        "select memberLevel from Member order by createdAt desc limit 1"
      );
      const targetKey = String(firstLevelRow.rows[0].memberLevel);
      cfg.forEach((lv) => {
        if (lv.key === targetKey) lv.label = "曜钻会员";
      });
      await c.execute({
        sql: "update StoreSettings set memberLevelConfig = ? where id = 1",
        args: [JSON.stringify(cfg)],
      });
      c.close();

      const diamondLabelExpr = `
        (() => {
          const el = document.querySelector('.lv-plaque[data-level=${JSON.stringify(targetKey)}] span');
          return el ? el.textContent : '';
        })()
      `;
      const before = await session.eval(diamondLabelExpr);
      await session.eval(
        "window.dispatchEvent(new CustomEvent('member-levels-changed')); true"
      );
      await sleep(2500);
      const after = await session.eval(diamondLabelExpr);
      console.log("=== 等级配置刷新 ===");
      console.log(JSON.stringify({ before, after }));
    }

    console.log("=== Electron 日志尾部 ===");
    console.log(logs.join("").slice(-1200));
  } finally {
    session.close();
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
