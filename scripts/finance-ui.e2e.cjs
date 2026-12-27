// 支出管理页 UI 实测（真实 Electron + CDP 驱动渲染进程）。
//
// 跑法：node scripts/finance-ui.e2e.cjs
//
// 验证目标（对应 M5 整改：财务页瘦身为「支出管理」）：
//   1) 侧边栏出现「支出管理」入口且可导航
//   2) 页面**不再展示**利润报表（营业额 / 毛利率 / 客单价 / 利润明细）
//   3) 保留支出侧能力：录入、分类汇总、台账、导出
//   4) 职责边界文案落地（提示去经营看板看经营结果）
//   5) 导出按钮存在且可点击
//
// 说明：走真实 Electron（静态导出 + preload IPC），不走浏览器 mock。

const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const { AUDIT_HELPERS } = require("./ui-e2e-lib.cjs");

const ROOT = path.resolve(__dirname, "..");
const CDP_PORT = 9334;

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
    // 1. 等 CDP 就绪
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

    // 2. 等应用加载
    await waitFor(
      async () => {
        const url = await session.eval("location.pathname");
        return url && url !== "";
      },
      40000
    );
    await sleep(1500);

    // 3. 等落到登录页或已在应用内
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

    // 4. 导航到支出管理页
    await session.eval(`
      (() => {
        const link = [...document.querySelectorAll('a')].find(a => {
          const href = a.getAttribute('href');
          return href === '/finance' || href === '/finance/';
        });
        if (link) { link.click(); return true; }
        return false;
      })()
    `);
    await sleep(1800);

    const navigated = await waitFor(
      async () => {
        const p = await session.eval("location.pathname");
        return p === "/finance" || p === "/finance/";
      },
      15000,
      300
    ).catch(async (e) => {
      const p = await session.eval("location.pathname").catch(() => "?");
      const body = await session
        .eval("document.body.innerText.slice(0, 400)")
        .catch(() => "?");
      const links = await session
        .eval(
          `[...document.querySelectorAll('a')].map(a => a.getAttribute('href')).filter(Boolean).join(',')`
        )
        .catch(() => "?");
      console.error(`--- 当前 pathname=${p} ---`);
      console.error(`--- 页面文本 ---\n${body}`);
      console.error(`--- 侧栏链接 ---\n${links}`);
      throw e;
    });
    eq(navigated, true, "导航到支出管理页");
    console.log("  · 已进入 /finance");

    // 5. 等数据加载
    await waitFor(
      async () => {
        const txt = await session.eval("document.body.innerText");
        return txt.includes("录入支出") && !txt.includes("加载中…");
      },
      20000,
      500
    );

    // ---------- 断言 ----------
    const text = await session.eval("document.body.innerText");
    console.log("--- 页面文本 ---" + text.slice(0, 1500));

    check("侧边栏出现「支出管理」入口", () => {
      ok(text.includes("支出管理"), "入口文案");
    });

    check("页面保留支出侧核心能力：录入 + 分类汇总 + 台账", () => {
      ok(text.includes("录入支出"), "录入表单");
      ok(text.includes("分类汇总"), "分类汇总");
      ok(text.includes("支出台账"), "台账");
      ok(text.includes("记录支出"), "提交按钮");
    });

    // 利润报表的指标卡标签（叶子节点）—— 用于精确断言「卡片已消失」
    const profitCards = await session.eval(`
      (() => {
        const labels = ['营业额', '商品成本', '毛利率', '客单价'];
        return labels.filter(l => [...document.querySelectorAll('*')].some(
          el => el.children.length === 0 && el.textContent.trim() === l
        ));
      })()
    `);

    check("页面**不再展示**利润报表（毛利率卡 / 客单价卡 / 利润明细柱图）", () => {
      // 这些是「读」侧内容，已整体上移到经营看板。
      // 注意：「导出利润表」按钮与职责提示里会提到"利润"字样 —— 那是**出口**不是**看板**，
      // 所以只断言「利润报表的呈现元素」消失，不做整词排除。
      ok(!text.includes("利润明细"), "不应出现利润明细柱图");
      // 「客单价」在利润报表里是指标卡；页面上不应出现该指标名
      ok(!text.includes("客单价"), "不应出现客单价卡");
      // 顶部的 6 张利润汇总卡（营业额 / 商品成本 / 利润 / 毛利率 / 客单价）整体消失。
      // ⚠️ 精确到 DOM 元素（叶子节点的独立标签）—— 正文里出现「毛利率」是正常的
      // （固定费用提示写着「固定支出 ÷ 毛利率」），整词排除会误报。
      eq(profitCards.length, 0, `仍存在的利润报表指标卡: ${profitCards.join(",")}`);
    });

    check("职责边界提示落地（提示去经营看板看经营结果）", () => {
      ok(text.includes("本页只管"), "边界说明");
      ok(text.includes("经营看板"), "指向看板");
      ok(text.includes("想看利润"), "台账区的看板入口");
    });

    const boardEntry = await session.eval(`(() => {
      const el = [...document.querySelectorAll('a')].find(a => (a.getAttribute('href') || '').includes('/dashboard') && a.textContent.includes('经营看板') && a.className.includes('petera-button'));
      if (!el) return null;
      return { cls: el.className, tag: el.tagName };
    })()`);
    check("经营看板入口走 Button（link 变体 + Next Link 渲染）", () => {
      ok(boardEntry, "经营看板链接");
      eq(boardEntry.tag, "A", "应渲染为 a");
      ok(boardEntry.cls.includes("petera-button"), `缺少 petera-button 类: ${boardEntry.cls}`);
      ok(boardEntry.cls.includes("hover:underline"), "link 变体 hover 下划线");
    });

    check("导出按钮存在（支出流水 + 利润表）", () => {
      ok(text.includes("导出支出流水"), "导出支出流水");
      ok(text.includes("导出利润表"), "导出利润表");
    });

    // 选「采购」类别 → 应显示「不计入利润」提示
    const selectInfo = await session.eval(`
      (() => {
        const triggers = [...document.querySelectorAll('[data-slot="select-trigger"]')];
        return {
          count: triggers.length,
          texts: triggers.map(t => t.textContent.trim()),
          roles: triggers.map(t => t.getAttribute('role')),
          slotAll: [...document.querySelectorAll('[data-slot]')].map(t => t.getAttribute('data-slot')).slice(0, 20),
        };
      })()
    `);
    const picked = await session.eval(`
      (() => {
        // Radix Select 的触发器带 data-slot="select-trigger"
        // 触发器文本含下拉箭头（如「房租▼」），用 startsWith 匹配
        const trigger = [...document.querySelectorAll('[data-slot="select-trigger"]')]
          .find(b => b.textContent.trim().startsWith('房租'));
        if (!trigger) return 'no-trigger';
        trigger.click();
        return 'opened';
      })()
    `);
    eq(picked, 'opened', '打开类别下拉');
    await sleep(700);
    const optionPicked = await session.eval(`
      (() => {
        const opt = [...document.querySelectorAll('[role=option]')]
          .find(o => o.textContent.trim() === '采购');
        if (!opt) return 'no-option';
        opt.click();
        return 'picked';
      })()
    `);
    eq(optionPicked, 'picked', '选择采购类别');
    await sleep(800);
    const afterCategory = await session.eval("document.body.innerText");
    check("采购类标注「不计入利润」提示", () => {
      ok(afterCategory.includes("不计入利润"), "采购提示");
      ok(afterCategory.includes("库存"), "指向库存模块");
    });

    // 录入校验：金额超上限要被拦住
    const amountRejected = await session.eval(`
      (() => {
        const setVal = (el, v) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const input = [...document.querySelectorAll('input[type=number]')][0];
        if (!input) return 'no-input';
        setVal(input, '99999999');
        const form = input.closest('form');
        const btn = form ? form.querySelector('button[type=submit]') : null;
        if (btn) btn.click();
        return 'submitted';
      })()
    `);
    eq(amountRejected, "submitted", "提交超限金额");
    await sleep(900);
    const afterSubmit = await session.eval("document.body.innerText");
    check("录入校验：单笔金额超上限被拦截并提示", () => {
      ok(
        afterSubmit.includes("不能超过") || afterSubmit.includes("请输入正确的费用金额"),
        "金额校验提示"
      );
    });

    // 分类汇总与台账的口径一致性：合计行 = 分类汇总求和
    const consistency = await session.eval(`
      (() => {
        const parse = (s) => Number(String(s).replace(/[^0-9.]/g, '')) || 0;
        const all = [...document.querySelectorAll('*')].filter(
          el => el.children.length === 0 && el.textContent.trim() === '合计 ¥'
        );
        // 台账区与分类汇总区各有一处「合计」，取所有匹配数值的最大值作对比
        const totals = [];
        for (const el of all) {
          const parent = el.parentElement;
          if (!parent) continue;
          const txt = parent.textContent || '';
          const m = txt.match(/合计\\s*¥([0-9,.]+)/);
          if (m) totals.push(parse(m[1]));
        }
        return totals;
      })()
    `);
    check("分类汇总合计与台账合计一致（同源同数）", () => {
      ok(Array.isArray(consistency), "合计集合");
      if (consistency.length >= 2) {
        ok(
          Math.abs(consistency[0] - consistency[1]) < 0.02,
          `分类汇总 ${consistency[0]} vs 台账 ${consistency[1]}`
        );
      }
    });

    // 探针：量几何（项目规约 —— 视觉改动必须实测，不能目测）
    const geometry = await session.eval(`
      (() => {
        const out = [];
        const btns = [...document.querySelectorAll('button')]
          .filter(b => /导出支出流水|导出利润表/.test(b.textContent));
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          const overflow = b.scrollWidth > b.clientWidth + 1;
          out.push(b.textContent.trim() + ' w=' + Math.round(r.width)
            + ' sw=' + b.scrollWidth + ' cw=' + b.clientWidth
            + ' overflow=' + overflow);
        }
        return out;
      })()
    `);
    console.log('--- geometry ---');
    for (const g of geometry) console.log('  ' + g);

    // 截图存档（视觉复核用）
    try {
      const shot = await session.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
      });
      require('fs').writeFileSync(
        path.join(ROOT, '.screenshots', 'm5-finance.png'),
        Buffer.from(shot.data, 'base64')
      );
      console.log('  · 已截图 .screenshots/m5-finance.png');
    } catch (e) {
      console.log('  · 截图失败：' + e.message);
    }

    // ================= M6：深色模式与可访问性 =================

    // 对比度审计（浅色）
    await session.eval(AUDIT_HELPERS);
    const lightContrast = await session.eval("auditContrast(4.5)");
    check(
      `对比度：浅色主题下正文对比度 ≥ 4.5:1（实测 ${lightContrast.length} 处不达标）`,
      () => {
        if (lightContrast.length > 0) {
          const detail = lightContrast
            .slice(0, 6)
            .map((b) => `${b.text} ${b.ratio}:1 (${b.fg} on ${b.bg})`)
            .join(" | ");
          throw new Error(detail);
        }
      }
    );

    // 深色主题（走主题系统完整路径：改 localStorage → reload）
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
        return p === "/finance" || p === "/finance/";
      },
      20000,
      400
    );
    await waitFor(
      async () => {
        const txt = await session.eval("document.body.innerText");
        return txt.includes("录入支出") && !txt.includes("加载中…");
      },
      25000,
      500
    );
    await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(600);

    const isDark = await session.eval(
      "document.documentElement.classList.contains('dark')"
    );
    check("深色主题已应用（.dark 类）", () => {
      ok(isDark, "html.dark");
    });

    // reload 后页面上下文重建 → 重新注入检测脚本
    await session.eval(AUDIT_HELPERS);
    const darkContrast = await session.eval("auditContrast(4.5)");
    check(
      `对比度：深色主题下正文对比度 ≥ 4.5:1（实测 ${darkContrast.length} 处不达标）`,
      () => {
        if (darkContrast.length > 0) {
          const detail = darkContrast
            .slice(0, 6)
            .map((b) => `${b.text} ${b.ratio}:1 (${b.fg} on ${b.bg})`)
            .join(" | ");
          throw new Error(detail);
        }
      }
    );

    // 深色截图
    try {
      const shot = await session.send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
      });
      require("fs").writeFileSync(
        path.join(ROOT, ".screenshots", "m6-finance-dark.png"),
        Buffer.from(shot.data, "base64")
      );
      console.log("  · 已截图 .screenshots/m6-finance-dark.png");
    } catch (e) {
      console.log("  · 截图失败：" + e.message);
    }

    // 键盘可达：导出按钮可聚焦且焦点环可见
    const keyboard = await session.eval(`
      (() => {
        const btn = [...document.querySelectorAll('button')]
          .find(b => b.textContent.includes('导出支出流水'));
        if (!btn) return { found: false };
        btn.focus();
        const focused = document.activeElement === btn;
        const cs = getComputedStyle(btn);
        const ring = cs.boxShadow && cs.boxShadow !== 'none';
        const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
        return { found: true, focused, ring, outline };
      })()
    `);
    check("键盘可达：导出按钮可聚焦且焦点环可见", () => {
      ok(keyboard.found, "找到导出按钮");
      ok(keyboard.focused, "聚焦成功");
      ok(keyboard.ring || keyboard.outline, `ring=${keyboard.ring} outline=${keyboard.outline}`);
    });

    // 空态文案：不能是干巴巴的「暂无数据」
    const emptyTexts = await session.eval(`
      [...document.querySelectorAll('[role="status"]')]
        .map(e => e.textContent.trim().slice(0, 60))
    `);
    check("空态文案：说清原因而非干巴巴的「暂无数据」", () => {
      for (const t of emptyTexts) {
        if (t === "暂无数据" || t === "暂无支出记录") {
          throw new Error(`空态文案未说明原因: ${t}`);
        }
      }
    });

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

  console.log(`\n支出管理页 UI 实测：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
}

void main();
