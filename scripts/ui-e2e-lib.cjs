// UI 实测共享模块：CDP 客户端 + 登录流程 + 对比度审计。
//
// 被 scripts/dashboard-ui.e2e.cjs 与 scripts/finance-ui.e2e.cjs 共用。

const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------- 迷你断言框架 ----------
function createAssert() {
  const state = { passed: 0, failures: [] };
  return {
    state,
    check(name, fn) {
      try {
        fn();
        state.passed += 1;
        console.log(`  ✓ ${name}`);
      } catch (e) {
        state.failures.push(`${name}\n    ${e.message}`);
        console.log(`  ✗ ${name}`);
      }
    },
    eq(actual, expected, label = "") {
      if (actual !== expected) {
        throw new Error(
          `${label} 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`
        );
      }
    },
    ok(v, label = "") {
      if (!v) throw new Error(`${label} 为空`);
    },
  };
}

// ---------- CDP ----------
async function cdpTargets(port) {
  return new Promise((resolve, reject) => {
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
      /* 继续等 */
    }
    await sleep(interval);
  }
  throw new Error("等待超时");
}

// ---------- 启动 Electron + 登录 ----------
async function launchAndLogin(port, options = {}) {
  const electronPath = require("electron");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_FORCE_IS_PACKAGED;
  env.ELECTRON_EMBEDDED = "1";
  env.PM_APP_PATH = path.join(ROOT, "dist", "app");
  // 隔离 userData：实测不污染真实本地库（主库在 userData/petmanager.db）
  if (options.userData) env.PM_USER_DATA = options.userData;

  const child = spawn(
    electronPath,
    [
      ".",
      "--no-sandbox",
      `--remote-debugging-port=${port}`,
      ...(options.extraArgs || []),
    ],
    { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] }
  );
  const logs = [];
  child.stdout.on("data", (d) => logs.push(d.toString()));
  child.stderr.on("data", (d) => logs.push(d.toString()));

  const target = await waitFor(async () => {
    const list = await cdpTargets(port);
    const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    return page || null;
  }, 40000).catch((e) => {
    console.error("--- Electron 启动日志 ---");
    console.error(logs.join("").slice(-3000));
    throw e;
  });
  console.log("  · CDP 已连接");

  const session = new Session(target.webSocketDebuggerUrl);
  await session.connect();
  await session.send("Runtime.enable");
  await session.send("Page.enable");

  await waitFor(
    async () => {
      const url = await session.eval("location.pathname");
      return url && url !== "";
    },
    40000
  );
  await sleep(1500);

  await waitFor(
    async () => {
      const p = await session.eval("location.pathname");
      return (
        p === "/login" || p === "/login/" || p === "/" || p === "/pos" || p === "/pos/"
      );
    },
    45000,
    600
  ).catch(async (e) => {
    const p = await session.eval("location.pathname").catch(() => "?");
    const body = await session
      .eval("document.body.innerText.slice(0, 300)")
      .catch(() => "?");
    console.error(`--- 当前 pathname=${p} ---`);
    console.error(`--- 页面文本 ---\n${body}`);
    console.error("--- Electron 日志 ---\n" + logs.join("").slice(-2000));
    throw e;
  });

  const onLoginPage = await session.eval(
    "location.pathname === '/login' || location.pathname === '/login/'"
  );
  if (onLoginPage) {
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

  return { session, child, logs };
}

/** 切换到指定主题（走主题系统的完整路径：改 localStorage → reload） */
async function switchTheme(session, mode, expectPath) {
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
      return p === expectPath || p === expectPath + "/";
    },
    20000,
    400
  );
  await sleep(1200);
  // 字体加载完成再量几何 —— reload 后字体还在换，量出来的 top 会随机差 1~2px
  await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
  await sleep(400);
}

/** 对比度审计脚本（注入页面执行） */
const AUDIT_HELPERS = `
  function parseColor(c) {
    const m = String(c).match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const parts = m[1].split(',').map(s => parseFloat(s.trim()));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  }
  function lum(c) {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }
  function over(fg, bg) {
    if (fg.a >= 1) return fg;
    return {
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1,
    };
  }
  function ratio(a, b) {
    const l1 = lum(a), l2 = lum(b);
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }
  function effectiveBg(el) {
    let node = el;
    while (node && node !== document.documentElement) {
      const c = parseColor(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0) return c;
      node = node.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }
  function auditContrast(minRatio) {
    const bad = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const text = node.textContent.trim();
      if (!text) continue;
      const el = node.parentElement;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.5) continue;
      if (el.closest('.sr-only')) continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      const fg = parseColor(cs.color);
      if (!fg) continue;
      const bg = effectiveBg(el);
      const cr = ratio(over(fg, bg), bg);
      const size = parseFloat(cs.fontSize);
      const weight = parseInt(cs.fontWeight, 10) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const need = large ? 3 : minRatio;
      if (cr < need) {
        bad.push({
          text: text.slice(0, 24),
          ratio: Math.round(cr * 100) / 100,
          need,
          size: Math.round(size),
          fg: cs.color,
          bg: 'rgb(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + ')',
        });
      }
    }
    return bad;
  }
`;

// 覆盖 AUDIT_HELPERS 的 parseColor：支持 Tailwind v4 color-mix / oklch 产出的颜色。
// 放在 AUDIT_HELPERS 之后拼接即可覆盖同名函数声明（函数提升，后者胜出）。
const OKLCH_PARSE = `
  function parseColor(c) {
    c = String(c).trim();
    let m = c.match(/rgba?\\(([^)]+)\\)/);
    if (m) {
      const p = m[1].split(',').map(s => parseFloat(s.trim()));
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    m = c.match(/oklch\\(\\s*([\\d.]+)(%?)\\s+([\\d.]+)\\s+([\\d.]+)(?:deg)?(?:\\s*\\/\\s*([\\d.]+%?))?\\s*\\)/);
    if (m) {
      const L = parseFloat(m[1]) / (m[2] === '%' ? 100 : 1);
      const C = parseFloat(m[3]);
      const H = parseFloat(m[4]) * Math.PI / 180;
      const a = C * Math.cos(H), b = C * Math.sin(H);
      const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
      const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
      const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
      const l = l_ ** 3, mm = m_ ** 3, s = s_ ** 3;
      const r = 4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s;
      const g = -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s;
      const bl = -0.0041960863 * l - 0.7034186147 * mm + 1.7076147010 * s;
      const gam = v => Math.max(0, Math.min(255, Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255)));
      const alpha = m[5] ? (m[5].endsWith('%') ? parseFloat(m[5]) / 100 : parseFloat(m[5])) : 1;
      return { r: gam(r), g: gam(g), b: gam(bl), a: alpha };
    }
    return null;
  }
`;

module.exports = {
  ROOT,
  sleep,
  createAssert,
  Session,
  waitFor,
  launchAndLogin,
  switchTheme,
  AUDIT_HELPERS,
  OKLCH_PARSE,
};
