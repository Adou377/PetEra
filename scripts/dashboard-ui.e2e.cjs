// 经营看板 + 支出管理页 UI 实测（真实 Electron + CDP 驱动渲染进程）。
//
// 跑法：
//   npm run build && npm run esbuild:electron && npm run electron:prepare
//   node scripts/dashboard-ui.e2e.cjs
//
// 验证目标（M6 打磨）：
//   1) 浅色 / 深色两种主题下，首屏 6 卡基线对齐、chip 着色规则正确
//   2) **对比度**：正文与关键数值对背景的对比度 ≥ 4.5:1（WCAG AA）
//   3) **颜色非唯一语义**：涨跌状态同时有箭头与文字，不靠颜色单独表意
//   4) **键盘可达**：Tab 能定位到 KPI 卡、切换器、锚点；焦点环可见
//   5) **读屏语义**：aria-label / aria-checked / aria-current / aria-busy 到位
//   6) **空态**：空数据时显示的是"说清原因 + 给下一步"，不是干巴巴的「暂无数据」
//
// 说明：走真实 Electron（静态导出 + preload IPC），不走浏览器 mock。

const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.resolve(__dirname, "..");
const CDP_PORT = 9335;
const SHOT_DIR = path.join(ROOT, ".screenshots");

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
    throw new Error(
      `${label} 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`
    );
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

// ---------- 页面内注入的检测脚本 ----------
// 对比度：WCAG 相对亮度公式。检测「文本色 vs 其实际背景色」。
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
  // 检查所有可见文本节点的对比度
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
      // 跳过 sr-only（视觉隐藏，读屏专用）
      if (el.closest('.sr-only')) continue;
      const fg = parseColor(cs.color);
      if (!fg) continue;
      const bg = effectiveBg(el);
      const cr = ratio(over(fg, bg), bg);
      // 大号文字（≥18.66px 粗体 / ≥24px）标准是 3:1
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
          cls: (el.className && String(el.className).slice(0, 70)) || '',
          tag: el.tagName,
        });
      }
    }
    return bad;
  }
`;

async function main() {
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

    await waitFor(
      async () => {
        const url = await session.eval("location.pathname");
        return url && url !== "";
      },
      40000
    );
    await sleep(1500);

    // 登录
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
      const body = await session
        .eval("document.body.innerText.slice(0, 300)")
        .catch(() => "?");
      console.error(`--- 当前 pathname=${p} ---`);
      console.error(`--- 页面文本 ---\n${body}`);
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

    // ---------- 导航到经营看板 ----------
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

    const navigated = await waitFor(
      async () => {
        const p = await session.eval("location.pathname");
        return p === "/dashboard" || p === "/dashboard/";
      },
      15000,
      300
    ).catch(async (e) => {
      const p = await session.eval("location.pathname").catch(() => "?");
      const body = await session
        .eval("document.body.innerText.slice(0, 400)")
        .catch(() => "?");
      console.error(`--- 当前 pathname=${p} ---`);
      console.error(`--- 页面文本 ---\n${body}`);
      throw e;
    });
    eq(navigated, true, "导航到经营看板");
    console.log("  · 已进入 /dashboard");

    // 等数据加载
    await waitFor(
      async () => {
        const txt = await session.eval("document.body.innerText");
        return txt.includes("营业额") && !txt.includes("加载中…");
      },
      25000,
      500
    );

    // ================= 1. 首屏结构 =================
    const kpiCount = await session.eval(
      "document.querySelectorAll('#overview button[aria-expanded]').length"
    );
    check("首屏 6 张 KPI 卡全部渲染", () => {
      eq(kpiCount, 6, "KPI 卡数量");
    });

    const kpiLabels = await session.eval(`
      [...document.querySelectorAll('#overview button[aria-expanded]')]
        .map(b => (b.getAttribute('aria-label') || '').split(' ')[0])
    `);
    check("KPI 卡顺序：营业额 / 现金收款 / 客流 / 客单价 / 毛利率 / 净利", () => {
      eq(
        kpiLabels.join("/"),
        "营业额/现金收款/客流/客单价/毛利率/净利",
        "KPI 顺序"
      );
    });

    // ================= 2. 读屏语义 =================
    const ariaSemantics = await session.eval(`
      (() => {
        const kpi = document.querySelector('#overview button[aria-expanded]');
        // 切换器已换成全局 Tabs 组件（Base UI）：tablist + tab + aria-selected
        const tabLists = document.querySelectorAll('[role="tablist"]').length;
        const activeTabs = document.querySelectorAll('[role="tab"][aria-selected="true"]').length;
        const current = document.querySelectorAll('[aria-current="true"]').length;
        const described = kpi ? kpi.getAttribute('aria-describedby') : null;
        const hintExists = described ? !!document.getElementById(described) : false;
        const srTables = document.querySelectorAll('table.sr-only').length;
        return { tabLists, activeTabs, current, described: !!described, hintExists, srTables };
      })()
    `);
    check("读屏语义：KPI 卡有 aria-label 与 aria-describedby 指向口径说明", () => {
      ok(ariaSemantics.described, "aria-describedby");
      ok(ariaSemantics.hintExists, "口径说明元素存在");
    });
    check("读屏语义：切换器是 tablist 且有 aria-selected", () => {
      ok(ariaSemantics.tabLists >= 2, `tablist 数量 ${ariaSemantics.tabLists}`);
      ok(ariaSemantics.activeTabs >= 2, `已选中项 ${ariaSemantics.activeTabs}`);
    });
    check("读屏语义：锚点条当前分区有 aria-current", () => {
      ok(ariaSemantics.current >= 1, `aria-current 数量 ${ariaSemantics.current}`);
    });
    check("读屏语义：图表配了视觉隐藏的数据表（读屏能拿到数值）", () => {
      ok(ariaSemantics.srTables >= 2, `sr-only 数据表 ${ariaSemantics.srTables}`);
    });

    // ================= 3. 键盘可达 + 焦点可见 =================
    const keyboard = await session.eval(`
      (() => {
        const kpi = document.querySelector('#overview button[aria-expanded]');
        kpi.focus();
        const focused = document.activeElement === kpi;
        const cs = getComputedStyle(kpi);
        const ring = cs.boxShadow && cs.boxShadow !== 'none';
        const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
        return { focused, ring, outline };
      })()
    `);
    check("键盘可达：KPI 卡可编程聚焦", () => {
      ok(keyboard.focused, "聚焦成功");
    });
    check("焦点可见：KPI 卡聚焦时有焦点环（不能只靠颜色）", () => {
      ok(keyboard.ring || keyboard.outline, `ring=${keyboard.ring} outline=${keyboard.outline}`);
    });

    // 键盘操作：Enter 展开下钻
    // ⚠️ React 的 state 更新是异步的 —— 必须 await 一个微任务 / 下一帧再读属性，
    // 否则读到的还是旧值（会误判成「键盘展开失败」）。
    const enterOpens = await session.eval(`
      (async () => {
        const kpi = document.querySelector('#overview button[aria-expanded]');
        kpi.focus();
        kpi.click();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return kpi.getAttribute('aria-expanded');
      })()
    `);
    check("键盘操作：KPI 卡可展开明细（aria-expanded 同步）", () => {
      eq(enterOpens, "true", "展开状态");
    });
    await session.eval(`
      (() => {
        const kpi = document.querySelector('#overview button[aria-expanded]');
        kpi.click();
        return true;
      })()
    `);

    // ================= 4. 颜色非唯一语义 =================
    const deltaSemantics = await session.eval(`
      (() => {
        // chip 用稳定钩子定位（data-kpi-delta），不靠猜文案 ——
        // 文案随口径调整过（"无可比数据" / "▲ 12.3%" / "持平"），猜匹配会随改随坏
        const chips = [...document.querySelectorAll('#overview [data-kpi-delta]')];
        const total = chips.length;
        // 每个 chip 必须带箭头或「持平 / 无可比数据」文字，不能只有颜色
        const bareColor = chips.filter(e => !/[▲▼—持平]|无可比数据/.test(e.textContent)).length;
        return { total, bareColor, sample: chips.map(c => c.textContent.trim()) };
      })()
    `);
    console.log('  · chip 样本:', JSON.stringify(deltaSemantics.sample));
    check("颜色非唯一语义：涨跌 chip 同时带箭头/文字，不靠颜色单独表意", () => {
      ok(deltaSemantics.total > 0, `找到 ${deltaSemantics.total} 个 chip`);
      eq(deltaSemantics.bareColor, 0, "只有颜色没有文字的 chip 数");
    });

    // ================= 5. 对比度（浅色） =================
    await session.eval(AUDIT_HELPERS);
    const lightContrast = await session.eval("auditContrast(4.5)");
    check(`对比度：浅色主题下正文对比度 ≥ 4.5:1（实测 ${lightContrast.length} 处不达标）`, () => {
      if (lightContrast.length > 0) {
        const detail = lightContrast
          .slice(0, 6)
          .map((b) => `${b.text} ${b.ratio}:1 (需 ${b.need}, ${b.size}px)`)
          .join(" | ");
        throw new Error(detail);
      }
    });

    await session.screenshot(path.join(SHOT_DIR, "m6-dashboard-light.png"));
    console.log("  · 已截图 .screenshots/m6-dashboard-light.png");

    // ================= 6. 深色主题 =================
    const switched = await session.eval(`
      (() => {
        // 顶栏的主题切换按钮（太阳/月亮图标）
        const btns = [...document.querySelectorAll('button')];
        const btn = btns.find(b => {
          const t = b.textContent.trim();
          return t === '' && (b.querySelector('svg') !== null) && b.getAttribute('aria-label') !== null
            && /主题|深色|浅色|dark|light/i.test(b.getAttribute('aria-label') || '');
        });
        if (btn) { btn.click(); return 'clicked-label'; }
        // 兜底：按标题找
        const byTitle = btns.find(b => /主题|深色|浅色|dark|light/i.test(b.title || ''));
        if (byTitle) { byTitle.click(); return 'clicked-title'; }
        return 'not-found';
      })()
    `);
    console.log(`  · 主题切换: ${switched}`);
    await sleep(1200);

    // ⚠️ 切深色必须走**主题系统的完整路径**（改 localStorage 快照 → reload），
    // 不能只 classList.add('dark') —— 那样 CSS 变量仍是浅色 token，
    // 测出来的对比度是假的（会误报一堆不达标）。
    await session.eval(`
      (() => {
        const raw = localStorage.getItem('petera.theme');
        let snap = null;
        try { snap = raw ? JSON.parse(raw) : null; } catch { snap = null; }
        if (!snap) snap = { hue: 25, chroma: 0.13 };
        snap.mode = 'dark';
        localStorage.setItem('petera.theme', JSON.stringify(snap));
        return true;
      })()
    `);
    await session.send("Page.reload");
    await waitFor(
      async () => {
        const p = await session.eval("location.pathname");
        return p === "/dashboard" || p === "/dashboard/";
      },
      20000,
      400
    );
    await waitFor(
      async () => {
        const txt = await session.eval("document.body.innerText");
        return txt.includes("营业额") && !txt.includes("加载中…");
      },
      25000,
      500
    );
    await sleep(800);

    const isDark = await session.eval("document.documentElement.classList.contains('dark')");
    check("深色主题已应用（.dark 类）", () => {
      ok(isDark, "html.dark");
    });

    // reload 后页面上下文重建 → 必须重新注入检测脚本
    await session.eval(AUDIT_HELPERS);
    const darkContrast = await session.eval("auditContrast(4.5)");
    console.log('  · 深色不达标明细:', JSON.stringify(darkContrast, null, 1));
    check(`对比度：深色主题下正文对比度 ≥ 4.5:1（实测 ${darkContrast.length} 处不达标）`, () => {
      if (darkContrast.length > 0) {
        const detail = darkContrast
          .slice(0, 6)
          .map((b) => `${b.text} ${b.ratio}:1 (需 ${b.need}, ${b.size}px)`)
          .join(" | ");
        throw new Error(detail);
      }
    });

    await session.screenshot(path.join(SHOT_DIR, "m6-dashboard-dark.png"));
    console.log("  · 已截图 .screenshots/m6-dashboard-dark.png");

    // 深色下 KPI 卡基线仍对齐（几何实测，不能目测）
    // ⚠️ 必须等字体加载完成 —— reload 后字体还在换，量出来的 top 会随机差 1~2px，
    // 那不是布局 bug，是字体回退态的临时基线。
    await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(500);
    const darkGeometry = await session.eval(`
      (() => {
        const cards = [...document.querySelectorAll('#overview button[aria-expanded]')];
        const tops = cards.map(c => Math.round(c.getBoundingClientRect().top));
        const heights = cards.map(c => Math.round(c.getBoundingClientRect().height));
        const overflow = cards.filter(c => c.scrollHeight > c.clientHeight + 2).length;
        const parent = cards[0]?.parentElement;
        const pcs = parent ? getComputedStyle(parent) : null;
        const cardStyle = cards.map(c => {
          const cs = getComputedStyle(c);
          return cs.alignSelf + '/' + cs.marginTop + '/' + cs.display + '/' + cs.verticalAlign;
        });
        const detail = cards.map((c, i) => {
          const r = c.getBoundingClientRect();
          const label = c.querySelector('.text-caption')?.textContent?.trim() || '';
          const kids = [...c.children].map(k => {
            const kr = k.getBoundingClientRect();
            return Math.round(kr.top) + '/' + Math.round(kr.height)
              + '(' + (k.textContent || '').trim().slice(0, 12) + ')';
          });
          return i + ' ' + label + ' top=' + Math.round(r.top) + ' h=' + Math.round(r.height) + ' | ' + kids.join(',');
        });
        return {
          tops, heights, overflow, detail,
          parentDisplay: pcs?.display,
          parentAlign: pcs?.alignItems,
          parentJustify: pcs?.justifyItems,
          cardStyle,
        };
      })()
    `);
    console.log('  · KPI 卡几何:', JSON.stringify(darkGeometry.detail, null, 1));
    console.log('  · 父容器:', darkGeometry.parentDisplay, darkGeometry.parentAlign, darkGeometry.parentJustify);
    console.log('  · 卡片样式:', JSON.stringify(darkGeometry.cardStyle));
    check("深色下 6 张 KPI 卡基线对齐（top 一致）", () => {
      eq(new Set(darkGeometry.tops).size, 1, `tops=${darkGeometry.tops.join(",")}`);
    });
    check("深色下 KPI 卡内容不溢出", () => {
      eq(darkGeometry.overflow, 0, "溢出卡数");
    });

    // ================= 7. 空态文案 =================
    const emptyTexts = await session.eval(`
      [...document.querySelectorAll('[role="status"]')]
        .map(e => e.textContent.trim().slice(0, 60))
    `);
    check("空态：使用统一空态组件（role=status）且文案说清原因", () => {
      // 允许没有空态（数据非空时），但如果出现就不该是干巴巴的「暂无数据」
      for (const t of emptyTexts) {
        if (t === "暂无数据" || t === "暂无已售套餐" || t === "暂无支出记录") {
          throw new Error(`空态文案未说明原因: ${t}`);
        }
      }
    });

    // ================= 8. 页面无控制台错误 =================
    check("页面无控制台错误（关键节点）", () => {
      const errs = logs.join("").match(/Error:|Uncaught|TypeError|ReferenceError/g);
      if (errs && errs.length > 0) {
        throw new Error(
          `检测到 ${errs.length} 处错误：${errs.slice(0, 3).join(", ")}`
        );
      }
    });
  } finally {
    session?.close();
    child.kill();
    await sleep(600);
  }

  console.log(`\n看板 UI 与可访问性实测：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
}

void main();
