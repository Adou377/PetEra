// 「门店与账号」UI 实测（真实 Electron + CDP 驱动渲染进程）。
//
// 跑法：
//   npm run build && npm run esbuild:electron && npm run electron:prepare
//   node scripts/settings-account-ui.e2e.cjs
//
// 使用 PM_USER_DATA 隔离 userData，避免与正在运行的 PetEra 实例争抢单实例锁，
// 也不污染真实账号数据。验证改名、双主题对比度、昵称/头像保存与顶栏同步、
// 恢复默认、未保存守卫。走真实 IPC 与 SQLite，不走 mock。

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  sleep,
  Session,
  waitFor,
  launchAndLogin,
  switchTheme,
  AUDIT_HELPERS,
  OKLCH_PARSE,
} = require("./ui-e2e-lib.cjs");

const CDP_PORT = 9342;
const MIN_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${e.message}`);
    console.log(`  ✗ ${name} — ${e.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "petera-settings-e2e-"));
  process.env.PM_USER_DATA = userData;
  const pngPath = path.join(userData, "avatar-test.png");
  fs.writeFileSync(pngPath, Buffer.from(MIN_PNG_BASE64, "base64"));

  let child;
  let session;
  try {
    const launched = await launchAndLogin(CDP_PORT);
    child = launched.child;
    session = launched.session;

    const origin = await session.eval("location.origin");
    await session.send("Page.navigate", { url: `${origin}/settings/store/` });
    await waitFor(
      async () => (await session.eval("document.body.innerText")).includes("门店与账号"),
      20000
    );
    await sleep(1000);
    await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");

    // 首次登录会延迟 800ms 弹出「致用户的一封信」，先关闭以免遮罩拦截点击
    await waitFor(
      async () =>
        session.eval(
          `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === '我知道了')`
        ),
      5000
    ).catch(() => {});
    await session.eval(`
      (() => {
        const btn = [...document.querySelectorAll('button')]
          .find(b => b.textContent.trim() === '我知道了');
        if (btn) btn.click();
      })()
    `);
    await waitFor(
      async () =>
        session.eval(
          `![...document.querySelectorAll('button')].some(b => b.textContent.trim() === '我知道了')`
        ),
      5000
    ).catch(() => {});
    await sleep(300);

    const text = () => session.eval("document.body.innerText");

    console.log("\n[1] 信息架构与文案");
    await check("导航与卡片标题已改为「门店与账号」，无「营业时间」残留", async () => {
      const t = await text();
      assert(t.includes("门店与账号"), "找不到「门店与账号」");
      assert(!t.includes("营业时间"), "仍残留已删除的「营业时间」");
    });
    await check("账号资料 / 门店资料分区与头像操作齐备", async () => {
      const t = await text();
      assert(t.includes("账号资料") && t.includes("门店资料"), "缺少分组标题");
      assert(t.includes("上传头像") && t.includes("恢复默认"), "缺少头像操作入口");
      assert(t.includes("仅保存在本机"), "缺少本地存储告知");
    });

    console.log("\n[2] 浅/深双主题对比度");
    for (const mode of ["light", "dark"]) {
      await switchTheme(session, mode, "/settings/store/");
      const bad = await session.eval(
        `${AUDIT_HELPERS}\n${OKLCH_PARSE}\nauditContrast(4.5)`
      );
      await check(`${mode} 主题对比度 ≥ 4.5:1（问题 ${bad.length} 处）`, async () => {
        assert(bad.length === 0, JSON.stringify(bad.slice(0, 5)));
      });
    }
    await switchTheme(session, "light", "/settings/store/");

    console.log("\n[3] 昵称校验与修改");
    await setInput(session, "#account-nickname", "   ");
    await clickSave(session);
    await sleep(300);
    await check("空白昵称阻止保存并原位报错", async () => {
      const err = await session.eval(
        `document.querySelector('#account-nickname-error')?.textContent ?? ''`
      );
      assert(err.includes("请填写昵称"), `实际错误：${err}`);
    });

    await setInput(session, "#account-nickname", "  小陈  ");
    await clickSave(session);
    await waitFor(async () => (await text()).includes("已保存"), 10000);
    await check("昵称去首尾空格后保存成功，顶栏同步显示「小陈」", async () => {
      const topbar = await session.eval(
        `document.querySelector('header [class*="user-menu"]')?.textContent ?? ''`
      );
      assert(topbar.includes("小陈"), `顶栏文本：${topbar}`);
    });

    console.log("\n[4] 头像上传与顶栏同步");
    const { root } = await session.send("DOM.getDocument");
    const { nodeId } = await session.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: 'input[type="file"]',
    });
    await check("存在隐藏文件输入框", async () => {
      assert(Boolean(nodeId), "未找到 input[type=file]");
    });
    await session.send("DOM.setFileInputFiles", { files: [pngPath], nodeId });
    await waitFor(
      async () => session.eval(`!!document.querySelector('img[alt="账号头像预览"]')`),
      10000
    );
    await check("选择图片后预览出现圆形头像", async () => {
      const t = await text();
      assert(t.includes("未保存"), "上传后未进入未保存状态");
    });
    await clickSave(session);
    await waitFor(
      async () =>
        session.eval(`!!document.querySelector('header img[alt="当前账号头像"]')`),
      10000
    );
    // 账号菜单头像位于 Popover.Portal 内，展开后才挂载
    await session.eval(`document.querySelector('header [class*="user-menu"]')?.click()`);
    await waitFor(
      async () =>
        session.eval(`document.querySelectorAll('img[alt="当前账号头像"]').length >= 2`),
      10000
    );
    await check("保存后顶栏触发器与账号菜单两处头像同步", async () => {});
    await session.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(300);

    await session.send("Page.reload");
    await waitFor(
      async () => session.eval(`!!document.querySelector('#account-nickname')`),
      20000
    );
    await sleep(600);
    await check("刷新后头像与昵称已从 SQLite 恢复", async () => {
      const okPersist = await session.eval(`
        !!document.querySelector('header img[alt="当前账号头像"]') &&
        (document.querySelector('header [class*="user-menu"]')?.textContent ?? '').includes('小陈')
      `);
      assert(okPersist, "刷新后未保持头像或昵称");
    });

    console.log("\n[5] 恢复默认头像");
    await clickTextButton(session, "恢复默认");
    await clickSave(session);
    await waitFor(
      async () =>
        session.eval(`!document.querySelector('header img[alt="当前账号头像"]')`),
      10000
    );
    await check("恢复默认后顶栏触发器回退首字头像", async () => {});

    console.log("\n[6] 未保存守卫");
    await setInput(session, "#account-nickname", "老板");
    await sleep(200);
    await check("修改后出现「未保存」标记", async () => {
      assert((await text()).includes("未保存"), "未出现未保存标记");
    });
    await session.eval(`
      (() => {
        const link = [...document.querySelectorAll('a[href]')]
          .find(a => a.getAttribute('href') === '/settings/cashier');
        if (link) link.click();
      })()
    `);
    await sleep(400);
    await check("离开时弹出应用内确认框", async () => {
      assert((await text()).includes("有未保存的修改"), "未出现应用内确认框");
    });
  } catch (e) {
    console.error("\n✗ 实测异常：", e.message);
    process.exitCode = 1;
  } finally {
    session?.close();
    if (child && !child.killed) child.kill("SIGKILL");
    await sleep(400);
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }

  console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
}

async function setInput(session, selector, value) {
  await session.eval(`
    (() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('找不到输入 ${selector}');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()
  `);
  await sleep(150);
}

async function clickSave(session) {
  await session.eval(`
    (() => {
      const btn = [...document.querySelectorAll('button')]
        .find(b => b.textContent.includes('保存修改'));
      if (!btn) throw new Error('找不到保存按钮');
      btn.click();
      return true;
    })()
  `);
}

async function clickTextButton(session, label) {
  await session.eval(`
    (() => {
      const btn = [...document.querySelectorAll('button')]
        .find(b => b.textContent.includes(${JSON.stringify(label)}));
      if (!btn) throw new Error('找不到按钮 ${label}');
      btn.click();
      return true;
    })()
  `);
  await sleep(200);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
