// 寄养管理功能增强 UI 实测（真实 Electron + CDP 驱动渲染进程）。
//
// 跑法：
//   npm run build && npm run esbuild:electron && npm run electron:prepare
//   node scripts/boarding-ui.e2e.cjs
//
// 验证：
//   1) 迁移：存量笼位按规格回填 58/68/88；在住 Boarding.dailyRate 快照不变
//   2) 设置页：寄养计费参数 → 寄养默认计费参数（押金 + 三档预设价）显示与保存
//   3) 笼位看板：价格展示、身份分层（图标 + 主人标签）、三态点击分流、编辑按钮事件隔离
//   4) 入住登记：从空闲卡片带入笼位与日价
//   5) 在住详情抽屉：摘要、挂牌价/快照价并列、离店登记与查看记录双出口
//   6) 寄养记录：跨页自动定位 + 高亮（aria-current）
//   7) 浅/深主题对比度审计 ≥ 4.5:1

const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { createClient } = require("@libsql/client");
const {
  ROOT,
  sleep,
  createAssert,
  Session,
  waitFor,
  switchTheme,
  AUDIT_HELPERS,
  OKLCH_PARSE,
} = require("./ui-e2e-lib.cjs");

const CDP_PORT = 9392;
const ISO = path.join(ROOT, ".tmp-boarding-e2e");
const SHOT_DIR = path.join(ROOT, ".screenshots");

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

async function prepareIsoDb() {
  fs.rmSync(ISO, { recursive: true, force: true });
  fs.mkdirSync(ISO, { recursive: true });
  const src = path.join(ROOT, "prisma", "dev.db");
  const dst = path.join(ISO, "petmanager.db");
  if (!fs.existsSync(src)) throw new Error("缺少 prisma/dev.db，无法做存量迁移实测");
  fs.copyFileSync(src, dst);
}

async function login(session) {
  await waitFor(
    async () => {
      const p = await session.eval("location.pathname");
      return p === "/login" || p === "/login/" || p === "/" || p === "/dashboard" || p === "/pos";
    },
    45000,
    600
  );

  const onLogin = await session.eval(
    "location.pathname === '/login' || location.pathname === '/login/'"
  );
  if (!onLogin) return;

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
      if (account) setVal(account, '18888888888');
      if (pass) setVal(pass, '123456');
      const btn = [...document.querySelectorAll('button[type=submit]')]
        .find(b => b.innerText.trim() === '登录');
      if (btn) btn.click();
      return true;
    })()
  `);
  await sleep(4000);
}

async function goto(session, href) {
  await session.eval(`(() => { location.href = '${href}'; return true; })()`);
  await waitFor(
    async () => (await session.eval("location.pathname")) === href,
    20000,
    300
  );
  await sleep(1400);
  await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
}

async function clickByText(session, selector, text) {
  return session.eval(`
    (() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const el = els.find(e => (e.textContent || '').includes(${JSON.stringify(text)}));
      if (!el) return false;
      el.click();
      return true;
    })()
  `);
}

async function main() {
  const assert = createAssert();
  await prepareIsoDb();
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const electronPath = require("electron");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_FORCE_IS_PACKAGED;
  env.ELECTRON_EMBEDDED = "1";
  env.PM_APP_PATH = path.join(ROOT, "dist", "app");
  env.PM_USER_DATA = ISO;

  const child = spawn(
    electronPath,
    [".", "--no-sandbox", `--remote-debugging-port=${CDP_PORT}`],
    { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] }
  );
  const logs = [];
  child.stdout.on("data", (d) => logs.push(d.toString()));
  child.stderr.on("data", (d) => logs.push(d.toString()));

  let session = null;
  try {
    const target = await waitFor(async () => {
      const list = await cdpTargets();
      return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || null;
    }, 60000).catch((e) => {
      console.error("--- Electron 日志 ---\n" + logs.join("").slice(-3000));
      throw e;
    });
    session = new Session(target.webSocketDebuggerUrl);
    await session.connect();
    await session.send("Runtime.enable");
    await session.send("Page.enable");
    console.log("  · CDP 已连接");

    await login(session);
    await sleep(1200);
    // 关闭首次进入的「致用户的一封信」弹窗（若存在）
    await clickByText(session, "button", "我知道了");
    await sleep(400);

    // ---------- 1. 迁移与数据 ----------
    console.log("\n[1] 迁移与数据");
    const db = createClient({ url: `file:${path.join(ISO, "petmanager.db")}` });
    const cages = (await db.execute("SELECT code, size, dailyRate FROM Cage ORDER BY code")).rows;
    const settings = (await db.execute("SELECT boardingDefaultDeposit, boardingSmallDailyRate, boardingMediumDailyRate, boardingLargeDailyRate FROM StoreSettings WHERE id = 1")).rows[0];
    const checkedIn = (await db.execute("SELECT boardingNo, dailyRate FROM Boarding WHERE status = 'CHECKED_IN' ORDER BY boardingNo")).rows;
    db.close();

    assert.check("存量笼位按规格回填 58 / 68 / 88", () => {
      const rate = (size) => (size === "SMALL" ? 58 : size === "MEDIUM" ? 68 : 88);
      for (const c of cages) assert.eq(Number(c.dailyRate), rate(c.size), `笼位 ${c.code}`);
    });
    assert.check("设置项三档预设价初始化为 58 / 68 / 88", () => {
      assert.eq(Number(settings.boardingSmallDailyRate), 58);
      assert.eq(Number(settings.boardingMediumDailyRate), 68);
      assert.eq(Number(settings.boardingLargeDailyRate), 88);
    });
    assert.check("在住单日价快照未被回填改动", () => {
      assert.eq(checkedIn.length, 4, "在住单数");
      for (const b of checkedIn) assert.ok([80, 110, 150].includes(Number(b.dailyRate)), `${b.boardingNo} 快照价`);
    });

    // ---------- 2. 设置页 ----------
    console.log("\n[2] 设置页 · 寄养默认计费参数");
    await goto(session, "/settings/cashier");
    const settingsUi = await session.eval(`
      (() => {
        const val = (id) => document.getElementById(id)?.value ?? null;
        return {
          title: document.body.innerText.includes('寄养默认计费参数'),
          deposit: val('cashier-deposit'),
          small: val('cashier-small-rate'),
          medium: val('cashier-medium-rate'),
          large: val('cashier-large-rate'),
          hint: Array.from(document.querySelectorAll('[data-slot="hint-trigger"]')).some(
            (el) => el.closest('section')?.innerText.includes('寄养默认计费参数')
          ),
        };
      })()
    `);
    assert.check("设置页展示「寄养默认计费参数」与说明图标", () => {
      assert.eq(settingsUi.title, true);
      assert.eq(settingsUi.hint, true);
    });
    assert.check("押金与三档预设价回填为 200 / 58 / 68 / 88", () => {
      assert.eq(settingsUi.deposit, "200");
      assert.eq(settingsUi.small, "58");
      assert.eq(settingsUi.medium, "68");
      assert.eq(settingsUi.large, "88");
    });

    // 改小笼预设价 62 并保存，验证后续新增笼位按新价预填且存量笼位不变
    await session.eval(`
      (() => {
        const el = document.getElementById('cashier-small-rate');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, '62');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()
    `);
    await sleep(300);
    await clickByText(session, "button", "保存计费参数");
    await sleep(900);
    const savedRate = await session.eval("document.getElementById('cashier-small-rate')?.value");
    assert.check("设置页修改预设价并保存生效", () => assert.eq(savedRate, "62"));

    // ---------- 3. 笼位看板 ----------
    console.log("\n[3] 笼位看板");
    await goto(session, "/boarding");
    await waitFor(async () => (await session.eval("document.body.innerText.includes('A-03')")), 15000, 300);
    await sleep(600);

    const board = await session.eval(`
      (() => {
        const cards = [...document.querySelectorAll('[role="button"][aria-label*="笼位 "]')];
        const find = (code) => cards.find(c => c.getAttribute('aria-label').includes('笼位 ' + code + '，'));
        const a03 = find('A-03');
        const a01 = find('A-01');
        const a05 = find('A-05');
        return {
          count: cards.length,
          a03Text: a03?.innerText ?? '',
          a01Text: a01?.innerText ?? '',
          a01Label: a01?.getAttribute('aria-label') ?? '',
          a01HasOwnerLabel: (a01?.innerText || '').includes('主人：'),
          a01Svgs: a01?.querySelectorAll('svg').length ?? 0,
          a05Text: a05?.innerText ?? '',
          groupPrices: [...document.querySelectorAll('div')]
            .map(d => d.textContent)
            .filter(t => t && /^[小中大]笼/.test(t) && t.includes('¥'))
            .slice(0, 3),
        };
      })()
    `);
    assert.check("12 张笼位卡片渲染，空闲卡片显示挂牌价", () => {
      assert.eq(board.count, 12, "卡片数");
      assert.ok(board.a03Text.includes("¥58/天"), `A-03 文本=${board.a03Text}`);
    });
    assert.check("占用卡片显示本单快照价而非挂牌价", () => {
      assert.ok(board.a01Text.includes("本单 ¥80/天"), `A-01 文本=${board.a01Text}`);
    });
    assert.check("身份区分采用图标 + 主人文字标签双冗余", () => {
      assert.eq(board.a01HasOwnerLabel, true);
      assert.ok(board.a01Svgs >= 3, `占用卡片图标数=${board.a01Svgs}`);
      assert.ok(board.a01Label.includes("主人"), "aria-label 含主人");
    });
    assert.check("分组标题显示规格价格", () => {
      assert.ok(board.groupPrices.length >= 3, `分组=${JSON.stringify(board.groupPrices)}`);
    });

    await session.screenshot(path.join(SHOT_DIR, "boarding-board-light.png"));

    // 新增笼位：验证按新预设价 62 预填，且存量笼位仍为 58
    await clickByText(session, "button", "新增笼位");
    await sleep(700);
    const newCageForm = await session.eval(`
      (() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        const inputs = [...(dialog?.querySelectorAll('input') ?? [])];
        return {
          rate: inputs.find(i => i.type === 'number')?.value ?? null,
          hint: dialog?.innerText.includes('¥62/天预填') ?? false,
        };
      })()
    `);
    assert.check("新增笼位按最新小笼预设价 62 预填", () => {
      assert.eq(newCageForm.rate, "62");
      assert.eq(newCageForm.hint, true);
    });
    await session.eval(`
      (() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        const code = dialog?.querySelectorAll('input')[0];
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(code, 'D-01');
        code.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()
    `);
    await sleep(300);
    await clickByText(session, '[role="dialog"] button', "创建笼位");
    await sleep(1100);
    const createdCage = await session.eval(`
      (() => {
        const card = [...document.querySelectorAll('[role="button"][aria-label*="笼位 "]')]
          .find(c => c.getAttribute('aria-label').includes('笼位 D-01，'));
        return card?.innerText ?? '';
      })()
    `);
    assert.check("新增笼位 D-01 挂牌价为 62，存量 A-03 仍为 58", () => {
      assert.ok(createdCage.includes("¥62/天"), `D-01=${createdCage}`);
      assert.ok(board.a03Text.includes("¥58/天"), "存量笼位被预设价改动影响");
    });

    // 空闲卡片点击 → 入住登记
    const clickedFree = await session.eval(`
      (() => {
        const card = [...document.querySelectorAll('[role="button"][aria-label*="笼位 "]')]
          .find(c => c.getAttribute('aria-label').includes('笼位 A-03，'));
        if (!card) return false;
        card.click();
        return true;
      })()
    `);
    await sleep(800);
    const checkInState = await session.eval(`
      (() => {
        const body = document.body.innerText;
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        const inputs = [...(dialog?.querySelectorAll('input') ?? [])];
        const rate = inputs.find(i => i.closest('div')?.textContent?.includes('每日费用'));
        return {
          clicked: ${clickedFree},
          open: body.includes('入住登记') && body.includes('确认入住'),
          rate: rate?.value ?? null,
        };
      })()
    `);
    assert.check("空闲卡片点击直达入住登记并带入日价 58", () => {
      assert.eq(checkInState.open, true, "入住弹窗未打开");
      assert.eq(checkInState.rate, "58", "带入日价");
    });

    // 0 元阻断 + 低于挂牌价提示（先选会员，使校验走到日价环节）
    await session.eval(`
      (() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        const input = [...(dialog?.querySelectorAll('input') ?? [])]
          .find(i => (i.placeholder || '').includes('搜索会员'));
        if (!input) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, '杜琳');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()
    `);
    await sleep(1200);
    await clickByText(session, '[role="dialog"] button', "杜琳");
    await sleep(500);

    const setCheckInRate = async (value) => session.eval(`
      (() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        const rate = [...(dialog?.querySelectorAll('input') ?? [])]
          .find(i => i.type === 'number' && i.closest('div')?.textContent?.includes('每日费用'));
        if (!rate) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(rate, '${value}');
        rate.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()
    `);
    await setCheckInRate("0");
    await sleep(300);
    await clickByText(session, '[role="dialog"] button', "确认入住");
    await sleep(600);
    const zeroBlocked = await session.eval(
      "document.body.innerText.includes('请输入正确的每日费用') && document.body.innerText.includes('确认入住')"
    );
    if (!zeroBlocked) {
      console.log("  · 0 元诊断:", await session.eval(`
        (() => {
          const dialog = document.querySelector('[data-slot="dialog-content"]');
          return JSON.stringify({
            inputs: [...(dialog?.querySelectorAll('input') ?? [])].map(i => ({ type: i.type, value: i.value, wrap: (i.closest('div')?.textContent || '').slice(0, 40) })),
            buttons: [...(dialog?.querySelectorAll('button') ?? [])].map(b => b.textContent.trim()).slice(-5),
            tail: document.body.innerText.slice(-250),
          });
        })()
      `));
    }
    await setCheckInRate("50");
    await sleep(400);
    const lowHint = await session.eval("document.body.innerText.includes('低于挂牌价 ¥58/天')");
    assert.check("0 元日价阻断提交，低于挂牌价给出确认提示", () => {
      assert.eq(zeroBlocked, true, "0 元未阻断");
      assert.eq(lowHint, true, "低价提示缺失");
    });

    // 关闭入住弹窗
    await clickByText(session, "button", "取消");
    await sleep(500);

    // 维修卡片点击 → toast 提示
    await session.eval(`
      (() => {
        const card = [...document.querySelectorAll('[role="button"][aria-label*="笼位 "]')]
          .find(c => c.getAttribute('aria-label').includes('笼位 A-05，'));
        card?.click();
        return true;
      })()
    `);
    await sleep(600);
    const maintToast = await session.eval("document.body.innerText.includes('维修中，请先置空闲')");
    assert.check("维修卡片点击仅提示且不打开入住登记", () => {
      assert.eq(maintToast, true);
    });

    // 编辑按钮事件隔离
    await session.eval(`
      (() => {
        const card = [...document.querySelectorAll('[role="button"][aria-label*="笼位 "]')]
          .find(c => c.getAttribute('aria-label').includes('笼位 A-03，'));
        const edit = [...(card?.querySelectorAll('button') ?? [])].find(b => (b.querySelector('[data-slot-name="idle"]')?.textContent ?? b.textContent).trim() === '编辑');
        edit?.click();
        return true;
      })()
    `);
    await sleep(700);
    const editState = await session.eval(`
      (() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        const rate = [...(dialog?.querySelectorAll('input') ?? [])]
          .find(i => i.closest('div')?.textContent?.includes('每日价格'));
        return {
          title: dialog?.textContent?.includes('编辑笼位 A-03') ?? false,
          rate: rate?.value ?? null,
          hint: dialog?.textContent?.includes('恢复预设价') ?? false,
          notCheckIn: !(dialog?.textContent?.includes('确认入住') ?? false),
        };
      })()
    `);
    assert.check("编辑按钮不触发整卡点击，弹窗带出日价与恢复预设价", () => {
      assert.eq(editState.title, true);
      assert.eq(editState.rate, "58");
      assert.eq(editState.hint, true);
      assert.eq(editState.notCheckIn, true);
    });
    await clickByText(session, "button", "取消");
    await sleep(500);

    // ---------- 4. 在住详情抽屉 + 跨页高亮 ----------
    console.log("\n[4] 在住详情抽屉与记录定位");
    // 先切到记录页并翻到最后一页，验证跨页定位回跳
    await clickByText(session, '[role="tab"]', "寄养记录");
    await sleep(900);
    await session.eval(`
      (() => {
        const btns = [...document.querySelectorAll('button')];
        const last = btns.filter(b => /^\\d+$/.test(b.textContent.trim())).pop();
        last?.click();
        return true;
      })()
    `);
    await sleep(900);
    const pageBefore = await session.eval("document.body.innerText.includes('共 86 条')");
    await clickByText(session, '[role="tab"]', "笼位看板");
    await sleep(900);

    await session.eval(`
      (() => {
        const card = [...document.querySelectorAll('[role="button"][aria-label*="笼位 "]')]
          .find(c => c.getAttribute('aria-label').includes('笼位 A-01，'));
        card?.click();
        return true;
      })()
    `);
    await sleep(1000);
    const sheet = await session.eval(`
      (() => {
        const content = document.querySelector('[data-slot="sheet-content"]');
        const text = content?.innerText ?? '';
        return {
          open: Boolean(content),
          text,
          hasOwner: text.includes('主人：'),
          hasSnapshot: text.includes('本单日价（快照）') && text.includes('¥80/天'),
          hasListPrice: text.includes('当前挂牌价') && text.includes('¥58/天'),
          hasSnapshotNote: text.includes('挂牌价已调整'),
          hasNotes: text.includes('喂食 / 用药叮嘱'),
          buttons: [...(content?.querySelectorAll('button') ?? [])].map(b => (b.querySelector('[data-slot-name="idle"]')?.textContent ?? b.textContent).trim()),
        };
      })()
    `);
    const noStatusToast = await session.eval("!document.body.innerText.includes('笼位状态已更新')");
    assert.check("占用卡片打开在住详情抽屉且未关单", () => {
      assert.eq(sheet.open, true);
      assert.ok(sheet.text.includes("在住详情 · A-01"));
      assert.eq(noStatusToast, true);
    });
    assert.check("详情展示身份、快照价与挂牌价并列及叮嘱", () => {
      assert.eq(sheet.hasOwner, true);
      assert.eq(sheet.hasSnapshot, true);
      assert.eq(sheet.hasListPrice, true);
      assert.eq(sheet.hasSnapshotNote, true);
      assert.eq(sheet.hasNotes, true);
    });
    assert.check("详情抽屉提供离店登记主按钮与查看记录次按钮", () => {
      assert.ok(sheet.buttons.includes("离店登记"));
      assert.ok(sheet.buttons.includes("查看寄养记录"));
    });

    await session.screenshot(path.join(SHOT_DIR, "boarding-detail-sheet.png"));

    // 次按钮：跨页定位高亮
    const clickedView = await clickByText(session, '[data-slot="sheet-content"] button', "查看寄养记录");
    await sleep(1600);
    const locate = await session.eval(`
      (() => {
        const row = document.querySelector('tr[aria-current="true"]');
        return {
          found: Boolean(row),
          text: row?.innerText ?? '',
          tab: [...document.querySelectorAll('[role="tab"]')]
            .find(t => t.getAttribute('aria-selected') === 'true')?.textContent?.trim() ?? '',
        };
      })()
    `);
    assert.check("点击「查看寄养记录」切 Tab 并跨页定位高亮目标行", () => {
      assert.eq(clickedView, true);
      assert.ok(locate.tab.includes("寄养记录"), `当前 tab=${locate.tab}`);
      assert.eq(locate.found, true, "未找到 aria-current 高亮行");
      assert.ok(locate.text.includes("A-01"), `高亮行=${locate.text}`);
      assert.eq(pageBefore, true, "记录总数应为 86");
    });
    await session.screenshot(path.join(SHOT_DIR, "boarding-records-highlight.png"));

    // 主按钮：详情抽屉 → 离店登记（仅打开预览，不确认，保证不改动数据）
    await clickByText(session, '[role="tab"]', "笼位看板");
    await sleep(800);
    await session.eval(`
      (() => {
        const card = [...document.querySelectorAll('[role="button"][aria-label*="笼位 "]')]
          .find(c => c.getAttribute('aria-label').includes('笼位 A-01，'));
        card?.click();
        return true;
      })()
    `);
    await waitFor(
      async () =>
        session.eval(`
          (() => {
            const btn = [...document.querySelectorAll('[data-slot="sheet-content"] button')]
              .find(b => (b.querySelector('[data-slot-name="idle"]')?.textContent ?? b.textContent).trim() === '离店登记');
            return Boolean(btn) && !btn.disabled;
          })()
        `),
      8000,
      200
    );
    await clickByText(session, '[data-slot="sheet-content"] button', "离店登记");
    // 离店登记弹窗打开后异步读取单号与计费预览，等数据就绪再断言
    const checkOutDialog = await waitFor(
      async () => {
        const st = await session.eval(`
          (() => {
            const dialog = document.querySelector('[data-slot="dialog-content"]');
            const text = dialog?.innerText ?? '';
            return {
              open: Boolean(dialog),
              hasNo: text.includes('BD20261204001'),
              hasFee: text.includes('寄养费用') && text.includes('合计'),
            };
          })()
        `);
        return st.open && st.hasNo ? st : null;
      },
      8000,
      250
    ).catch(async () =>
      session.eval(`
        (() => {
          const dialog = document.querySelector('[data-slot="dialog-content"]');
          const text = dialog?.innerText ?? '';
          return {
            open: Boolean(dialog),
            hasNo: text.includes('BD20261204001'),
            hasFee: text.includes('寄养费用') && text.includes('合计'),
          };
        })()
      `)
    );
    assert.check("详情抽屉主按钮调起离店登记并带入同一寄养单快照价", () => {
      assert.eq(checkOutDialog.open, true);
      assert.eq(checkOutDialog.hasNo, true);
      assert.eq(checkOutDialog.hasFee, true);
    });
    await session.eval(`
      (() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]');
        const close = [...(dialog?.querySelectorAll('button') ?? [])]
          .find(b => b.textContent.includes('取消') || (b.getAttribute('aria-label') || '').includes('关闭'));
        close?.click();
        return true;
      })()
    `);
    await sleep(500);

    // ---------- 5. 对比度审计 ----------
    console.log("\n[5] 浅 / 深主题对比度审计");
    for (const mode of ["light", "dark"]) {
      await switchTheme(session, mode, "/boarding");
      await goto(session, "/boarding");
      await waitFor(async () => (await session.eval("document.body.innerText.includes('A-03')")), 15000, 300);
      await sleep(500);
      await session.eval(AUDIT_HELPERS + "\n" + OKLCH_PARSE);
      const bad = await session.eval("auditContrast(4.5)");
      assert.check(`${mode} 主题看板对比度 ≥ 4.5:1`, () => {
        if (bad.length) throw new Error(JSON.stringify(bad.slice(0, 5)));
      });
      await session.screenshot(path.join(SHOT_DIR, `boarding-board-${mode}-audit.png`));
    }

    console.log(`\n结果：${assert.state.passed} 通过，${assert.state.failures.length} 失败`);
    if (assert.state.failures.length) {
      console.error(assert.state.failures.join("\n\n"));
      process.exitCode = 1;
    }
  } finally {
    session?.close();
    child.kill("SIGTERM");
    await sleep(600);
    if (child.exitCode === null) child.kill("SIGKILL");
    fs.rmSync(ISO, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
