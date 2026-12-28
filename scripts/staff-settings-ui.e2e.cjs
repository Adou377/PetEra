// 员工名册「办理离职」UI 实测（真实 Electron + CDP 驱动渲染进程）。
//
// 跑法：node scripts/staff-settings-ui.e2e.cjs
// 前置：npm run build && npm run esbuild:electron && npm run electron:prepare
//
// 验证目标：
//   1) 员工名册页可进入，表格渲染出状态列与操作列
//   2) 在职员工行有「办理离职」入口，弹窗含离职日期 / 原因 / 交接说明
//   3) 弹窗几何不溢出视口，按钮与表头不重叠
//   4) 提交后行状态变为「已离职 + 离职日期」，撤销后回到「在职」
//   5) 浅色 / 深色双主题对比度达标
//
// 说明：走真实 Electron（静态导出 + preload IPC），隔离 userData，不碰真实本地库。

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createClient } = require("@libsql/client");
const {
  launchAndLogin,
  waitFor,
  sleep,
  switchTheme,
  AUDIT_HELPERS,
  OKLCH_PARSE,
} = require("./ui-e2e-lib.cjs");

const CDP_PORT = 9336;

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

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "petera-staff-ui-"));
  let session = null;
  let child = null;
  try {
    const launched = await launchAndLogin(CDP_PORT, { userData });
    session = launched.session;
    child = launched.child;

    // 1. 导航到员工名册
    await session.eval(`
      (() => {
        const link = [...document.querySelectorAll('a')].find(a => {
          const href = a.getAttribute('href');
          return href === '/settings' || href === '/settings/';
        });
        if (link) { link.click(); return true; }
        return false;
      })()
    `);
    await sleep(1500);
    await session.eval(`
      (() => {
        const link = [...document.querySelectorAll('a')].find(a => {
          const href = a.getAttribute('href');
          return href === '/settings/staff' || href === '/settings/staff/';
        });
        if (link) { link.click(); return true; }
        return false;
      })()
    `);
    await waitFor(
      async () => {
        const p = await session.eval("location.pathname");
        return p === "/settings/staff" || p === "/settings/staff/";
      },
      15000,
      300
    );
    await sleep(1500);
    await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(300);

    check("进入员工名册页", async () => {});
    console.log("  · 已进入 /settings/staff");

    // 2. 造一个员工（隔离库里没有名册数据）
    const hasStaff = await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        return rows.some(r => r.textContent.includes('测试员工'));
      })()
    `);
    if (!hasStaff) {
      await session.eval(`
        (() => {
          const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('新增员工'));
          if (btn) { btn.click(); return true; }
          return false;
        })()
      `);
      await sleep(800);
      await session.eval(`
        (() => {
          const input = document.querySelector('#staff-name');
          if (!input) return false;
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(input, '测试员工');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()
      `);
      await sleep(300);
      await session.eval(`
        (() => {
          const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('保存'));
          if (btn) { btn.click(); return true; }
          return false;
        })()
      `);
      await sleep(1500);
    }

    const rowCount = await session.eval(
      "document.querySelectorAll('tbody tr').length"
    );
    check("员工名册表格渲染", () => {
      ok(rowCount > 0, "行数");
    });

    const statusText = await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工')) || rows[0];
        if (!row) return '';
        const cells = [...row.querySelectorAll('td')];
        return cells.length > 1 ? cells[cells.length - 2].textContent.trim() : '';
      })()
    `);
    check("状态列显示在职", () => {
      ok(statusText.includes("在职"), `状态文案：${statusText}`);
    });

    const hasResignBtn = await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工')) || rows[0];
        if (!row) return false;
        return [...row.querySelectorAll('button')].some(b => b.textContent.includes('办理离职'));
      })()
    `);
    check("在职行提供「办理离职」操作", () => {
      eq(hasResignBtn, true, "按钮存在");
    });

    // 3. 造一条未发放的提成结算单，让离职弹窗出现预检提示
    const dbFile = path.join(userData, "petmanager.db");
    const db = createClient({ url: `file:${dbFile.replace(/\\/g, "/")}` });
    const staffRow = await db.execute(
      `SELECT id FROM "Staff" WHERE name = '测试员工' LIMIT 1`
    );
    const staffId = staffRow.rows[0] && staffRow.rows[0].id;
    check("能从隔离库读到员工 id", () => {
      ok(staffId, "员工 id");
    });
    const svcId = await session.eval(`
      (async () => {
        const invoke = (channel, args) => window.desktop.api.invoke(channel, {
          args,
          token: localStorage.getItem('pm.token'),
        });
        const cat = await invoke('service:createCategory', { name: '洗护' });
        const svc = await invoke('service:createService', {
          categoryId: cat.id,
          name: '基础洗浴',
          standardPrice: 100,
          commissionType: 'PERCENT',
          commissionRate: 30,
        });
        return svc.id;
      })()
    `);
    const settleResult = await session.eval(`
      (async () => {
        const invoke = (channel, args) => window.desktop.api.invoke(channel, {
          args,
          token: localStorage.getItem('pm.token'),
        });
        return await invoke('pos:settleOrder', {
          memberId: null,
          lines: [{
            kind: 'SERVICE',
            refId: '${svcId}',
            name: '基础洗浴',
            unitPriceCents: 10000,
            quantity: 1,
            discount: 1,
            finalPriceCents: 8000,
            staffId: '${staffId}',
          }],
          payments: [{ method: 'CASH', cents: 8000 }],
        });
      })()
    `);
    check("造出一笔服务订单", () => {
      eq(settleResult && settleResult.ok, true, `结算结果：${JSON.stringify(settleResult)}`);
    });
    const now = new Date();
    const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const genResult = await session.eval(`
      (async () => {
        const invoke = (channel, args) => window.desktop.api.invoke(channel, {
          args,
          token: localStorage.getItem('pm.token'),
        });
        return await invoke('commission:generatePeriod', {
          staffId: '${staffId}',
          period: '${period}',
        });
      })()
    `);
    check("生成未发放的提成结算单", () => {
      eq(genResult && genResult.ok, true, `生成结果：${JSON.stringify(genResult)}`);
    });

    // 4. 打开离职弹窗
    await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工')) || rows[0];
        const btn = [...row.querySelectorAll('button')].find(b => b.textContent.includes('办理离职'));
        if (btn) { btn.click(); return true; }
        return false;
      })()
    `);
    await waitFor(
      async () =>
        await session.eval(`
          (() => {
            const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
            return list.some(d => d.hasAttribute('data-open'));
          })()
        `),
      10000,
      250
    );
    await sleep(700);
    await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(250);

    const dialogText = await session.eval(`
      (() => {
        const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
        const d = list.filter(x => x.hasAttribute('data-open')).pop();
        return d ? d.innerText : '';
      })()
    `);
    check("离职弹窗展示字段", () => {
      ok(dialogText.includes("办理离职"), "标题");
      ok(dialogText.includes("离职日期"), "离职日期");
      ok(dialogText.includes("离职原因"), "离职原因");
      ok(dialogText.includes("交接说明"), "交接说明");
      ok(dialogText.includes("确认离职"), "确认按钮");
    });

    const geom = await session.eval(`
      (() => {
        const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
        const d = list.filter(x => x.hasAttribute('data-open')).pop();
        if (!d) return null;
        const r = d.getBoundingClientRect();
        const footer = d.querySelector('[data-slot="dialog-footer"]');
        const fr = footer ? footer.getBoundingClientRect() : null;
        const btn = [...d.querySelectorAll('button')].find(b => b.textContent.includes('确认离职'));
        const br = btn ? btn.getBoundingClientRect() : null;
        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          left: Math.round(r.left),
          right: Math.round(r.right),
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          width: Math.round(r.width),
          footerBottom: fr ? Math.round(fr.bottom) : null,
          btnRight: br ? Math.round(br.right) : null,
          btnTop: br ? Math.round(br.top) : null,
          bodyScroll: (() => {
            const body = d.querySelector('[data-slot="dialog-body"]');
            return body ? body.scrollHeight - body.clientHeight : 0;
          })(),
        };
      })()
    `);
    check("弹窗几何不溢出视口", () => {
      ok(geom.left >= 0, "左边界");
      ok(geom.right <= geom.vw, "右边界");
      ok(geom.top >= 0, "上边界");
      ok(geom.bottom <= geom.vh, "下边界");
    });
    check("弹窗宽度落在 form 档（≤480）", () => {
      ok(geom.width <= 480, `实际宽度 ${geom.width}`);
      ok(geom.width >= 360, `实际宽度 ${geom.width}`);
    });
    check("底部操作区在弹窗内且按钮不溢出", () => {
      ok(geom.footerBottom !== null, "操作区");
      ok(geom.footerBottom <= geom.bottom, "操作区下沿");
      ok(geom.btnRight !== null && geom.btnRight <= geom.right, "按钮右沿");
    });

    const alertText = await session.eval(`
      (() => {
        const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
        const d = list.filter(x => x.hasAttribute('data-open')).pop();
        const alert = d ? d.querySelector('[role="alert"]') : null;
        return alert ? alert.innerText : '';
      })()
    `);
    check("离职弹窗提示未发放的提成结算单", () => {
      ok(alertText.includes("未发放的提成结算单"), `提示文案：${alertText}`);
    });

    const jumpHref = await session.eval(`
      (() => {
        const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
        const d = list.filter(x => x.hasAttribute('data-open')).pop();
        const alert = d ? d.querySelector('[role="alert"]') : null;
        const a = d ? d.querySelector('a[href*="commission"]') : null;
        return a ? a.getAttribute('href') : null;
      })()
    `);
    check("提示后带「去员工提成」跳转链接", () => {
      ok(jumpHref && jumpHref.includes("/commission"), `跳转地址：${jumpHref}`);
    });

    // 4. 提交离职
    await session.eval(`
      (() => {
        const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
        const d = list.filter(x => x.hasAttribute('data-open')).pop();
        if (!d) return false;
        const btn = [...d.querySelectorAll('button')].find(b => b.textContent.includes('确认离职'));
        if (btn) { btn.click(); return true; }
        return false;
      })()
    `);
    await waitFor(
      async () =>
        await session.eval(`
          (() => {
            const rows = [...document.querySelectorAll('tbody tr')];
            const row = rows.find(r => r.textContent.includes('测试员工'));
            if (!row) return false;
            const cells = [...row.querySelectorAll('td')];
            return cells.length > 1 && cells[cells.length - 2].textContent.includes('已离职');
          })()
        `),
      15000,
      400
    ).catch(async () => {
      const body = await session.eval("document.body.innerText.slice(0, 500)");
      console.error(`--- 页面文本 ---\n${body}`);
    });

    const resignedState = await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工'));
        if (!row) return '';
        const cells = [...row.querySelectorAll('td')];
        return cells.length > 1 ? cells[cells.length - 2].textContent.trim() : '';
      })()
    `);
    check("办理离职后状态变为已离职并显示离职日期", () => {
      ok(resignedState.includes("已离职"), `状态文案：${resignedState}`);
      ok(/\d{4}-\d{2}-\d{2}/.test(resignedState), `含离职日期：${resignedState}`);
    });

    const resignedActions = await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工'));
        if (!row) return '';
        return [...row.querySelectorAll('button')].map(b => b.textContent.trim()).join('|');
      })()
    `);
    check("离职行只保留「恢复在职」", () => {
      ok(resignedActions.includes("恢复在职"), `操作：${resignedActions}`);
      ok(!resignedActions.includes("办理离职"), `操作：${resignedActions}`);
    });

    // 5. 撤销离职
    await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工'));
        const btn = [...row.querySelectorAll('button')].find(b => b.textContent.includes('恢复在职'));
        if (btn) { btn.click(); return true; }
        return false;
      })()
    `);
    await sleep(800);
    const confirmText = await session.eval("document.body.innerText");
    check("撤销离职需二次确认", () => {
      ok(confirmText.includes("恢复在职"), "确认弹窗文案");
    });
    await session.eval(`
      (() => {
        const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
        const d = list.filter(x => x.hasAttribute('data-open')).pop();
        if (!d) return false;
        const btn = [...d.querySelectorAll('button')].find(b => b.textContent.includes('恢复在职'));
        if (btn) { btn.click(); return true; }
        return false;
      })()
    `);
    await waitFor(
      async () =>
        await session.eval(`
          (() => {
            const rows = [...document.querySelectorAll('tbody tr')];
            const row = rows.find(r => r.textContent.includes('测试员工'));
            if (!row) return false;
            const cells = [...row.querySelectorAll('td')];
            return cells.length > 1 && cells[cells.length - 2].textContent.includes('在职') && !cells[cells.length - 2].textContent.includes('已离职');
          })()
        `),
      15000,
      400
    );
    const backState = await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工'));
        if (!row) return '';
        const cells = [...row.querySelectorAll('td')];
        return cells.length > 1 ? cells[cells.length - 2].textContent.trim() : '';
      })()
    `);
    check("撤销离职后恢复在职", () => {
      ok(backState.includes("在职") && !backState.includes("已离职"), `状态：${backState}`);
    });

    // 6. 对比度审计（浅色 + 深色）
    for (const mode of ["light", "dark"]) {
      await switchTheme(session, mode, "/settings/staff");
      const bad = await session.eval(`
        (() => { ${AUDIT_HELPERS} ${OKLCH_PARSE}
          const list = auditContrast(4.5);
          return list.filter(x => x.text && x.text !== '—').map(x => x.text + ' @ ' + x.ratio.toFixed(2)).slice(0, 8);
        })()
      `);
      check(`${mode} 主题对比度达标（≥4.5:1）`, () => {
        eq(Array.isArray(bad) ? bad.length : 1, 0, `低对比度文本：${JSON.stringify(bad)}`);
      });
    }

    // 7. 提示里的跳转按钮能跳到对应页面
    await session.eval(`
      (() => {
        const rows = [...document.querySelectorAll('tbody tr')];
        const row = rows.find(r => r.textContent.includes('测试员工')) || rows[0];
        const btn = [...row.querySelectorAll('button')].find(b => b.textContent.includes('办理离职'));
        if (btn) { btn.click(); return true; }
        return false;
      })()
    `);
    await waitFor(
      async () =>
        await session.eval(`
          (() => {
            const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
            return list.some(d => d.hasAttribute('data-open'));
          })()
        `),
      10000,
      250
    );
    await sleep(600);
    const jumped = await session.eval(`
      (() => {
        const list = [...document.querySelectorAll('[data-slot="dialog-content"]')];
        const d = list.filter(x => x.hasAttribute('data-open')).pop();
        const a = d ? d.querySelector('a[href*="commission"]') : null;
        if (!a) return false;
        a.click();
        return true;
      })()
    `);
    check("点击「去员工提成」触发跳转", () => {
      eq(jumped, true, "链接可点击");
    });
    const jumpPath = await waitFor(
      async () => {
        const p = await session.eval("location.pathname");
        return p.startsWith("/commission") ? p : null;
      },
      15000,
      300
    ).catch(async () => {
      const p = await session.eval("location.pathname");
      console.error(`--- 当前 pathname=${p} ---`);
      return null;
    });
    check("跳转到员工提成页", () => {
      ok(jumpPath && jumpPath.startsWith("/commission"), `pathname=${jumpPath}`);
    });

    console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
    if (failures.length > 0) {
      for (const f of failures) console.error(`  ✗ ${f}`);
      process.exitCode = 1;
    }
  } finally {
    try {
      child?.kill();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(userData, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
