// 顶栏会员快速查档与收银台入口收口 UI 实测（真实 Electron + CDP）。
//
// 跑法：
//   npm run build && npm run esbuild:electron && npm run electron:prepare
//   node scripts/member-lookup-ui.e2e.cjs

const { launchAndLogin, waitFor, createAssert } = require("./ui-e2e-lib.cjs");

const PORT = 9341;
const assert = createAssert();

// 测试会员：手机号带随机尾号避免重跑撞唯一约束
const PHONE = `1380000${String(Math.floor(Math.random() * 9000) + 1000)}`;
const NAME = "实测查档员";

async function setComboboxValue(session, value) {
  await session.eval(`(() => {
    const input = document.querySelector('[role="combobox"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
}

async function dispatchKey(session, key, code) {
  await session.eval(`(() => {
    document.querySelector('[role="combobox"]')?.dispatchEvent(
      new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, bubbles: true, cancelable: true })
    );
    return true;
  })()`);
}

async function main() {
  const { session, child } = await launchAndLogin(PORT);
  try {
    await waitFor(async () => {
      const t = await session.eval("document.body.innerText");
      return t.includes("搜索会员 / 宠物");
    }, 20000);

    // 1. 顶栏入口：简化文案 + 快捷键徽标（字段罗列移入面板）
    const header = await session.eval(`(() => {
      const b = Array.from(document.querySelectorAll('header button')).find(x => x.textContent.includes('搜索会员 / 宠物'));
      return b ? { text: b.textContent.trim(), aria: b.getAttribute('aria-label') ?? '' } : null;
    })()`);
    assert.check("顶栏入口文案简化且快捷键自适应", () => {
      assert.ok(header, "未找到顶栏查档入口");
      assert.eq(header.text.includes("搜索会员 / 宠物"), true, header.text);
      assert.ok(header.text.includes("Ctrl K"), header.text);
      // 完整字段提示保留在 aria-label（读屏），不再挤占视觉空间
      assert.ok(header.aria.includes("姓名 · 宠物名 · 手机号 · 微信号"), header.aria);
    });

    // 2. Ctrl+K 唤起查档面板；占位符与空态保留字段说明
    // （先清掉最近查档残留，确保命中的是「空态说明」分支而非「最近查档」）
    await session.eval(`localStorage.removeItem("petera.memberLookup.recent")`);
    await session.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      modifiers: 2,
      key: "k",
      code: "KeyK",
      windowsVirtualKeyCode: 75,
    });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "k", code: "KeyK", windowsVirtualKeyCode: 75 });
    await waitFor(async () => {
      return await session.eval(`!!document.querySelector('[role="combobox"]')`);
    }, 8000);
    const placeholder = await session.eval(`document.querySelector('[role="combobox"]')?.getAttribute('placeholder') ?? ''`);
    assert.check("查档面板占位符含统一字段顺序", () => {
      assert.eq(placeholder, "搜索会员 / 宠物：姓名 · 宠物名 · 手机号 · 微信号");
    });
    const panelText = await session.eval(`document.querySelector('[data-slot="dialog-content"]')?.innerText ?? ''`);
    assert.check("空态说明检索字段并给出下一步", () => {
      assert.ok(panelText.includes("姓名 · 宠物名 · 手机号 · 微信号"), panelText);
    });

    // 3. 造测试会员（走主进程 IPC，与业务创建完全同源）
    const created = await session.eval(`(async () => {
      const r = await window.desktop.api.invoke("member:create", {
        args: { name: ${JSON.stringify(NAME)}, phone: ${JSON.stringify(PHONE)} },
        token: localStorage.getItem("pm.token"),
      });
      return JSON.stringify(r);
    })()`);
    console.log(`  · 测试会员创建：${created.slice(0, 160)}`);

    // 4. 键盘闭环实测：检索 → Tab 切动作（高亮跟随）→ Enter 执行
    await setComboboxValue(session, PHONE);
    await waitFor(async () => {
      return await session.eval(`!!document.querySelector('[id^="member-lookup-option-"]')`);
    }, 10000);
    const defaultAction = await session.eval(`(() => {
      const row = document.querySelector('[id^="member-lookup-option-0"]');
      const btns = [...row.querySelectorAll("button")];
      return { count: btns.length, active: row.querySelector('button[data-active="true"]')?.textContent ?? "" };
    })()`);
    assert.check("检索命中测试会员且默认动作为载入收银台", () => {
      assert.eq(defaultAction.count, 4, JSON.stringify(defaultAction));
      // 激活动作带回车标识（↵），断言用前缀匹配
      assert.ok(defaultAction.active.startsWith("载入收银台"), JSON.stringify(defaultAction));
    });

    await dispatchKey(session, "Tab", "Tab");
    await new Promise((r) => setTimeout(r, 300));
    const afterTab = await session.eval(`(() => {
      const row = document.querySelector('[id^="member-lookup-option-0"]');
      return row.querySelector('button[data-active="true"]')?.textContent ?? "";
    })()`);
    assert.check("Tab 切换动作且高亮可见地移动", () => {
      assert.ok(afterTab.startsWith("查看档案"), afterTab);
    });

    await dispatchKey(session, "Enter", "Enter");
    // MemberDetailSheet 消费 ?member= 深链打开详情后会 replaceState 清掉参数，
    // 因此断言 = 到达 /members 且详情 Sheet 打开并显示该会员
    await waitFor(async () => {
      const p = await session.eval("location.pathname");
      if (!p.startsWith("/members")) return false;
      return await session.eval(`(() => {
        const sheet = document.querySelector('[data-slot="sheet-content"]');
        return !!sheet && sheet.innerText.includes(${JSON.stringify(NAME)});
      })()`);
    }, 10000);
    assert.check("Enter 执行当前高亮动作（查看档案打开会员详情）", () => {
      assert.ok(true);
    });

    // 5. 收银台：无「更换会员」按钮；带入会员后 × 清除走既有确认逻辑
    await session.eval(`location.href = '/pos/'`);
    await waitFor(async () => {
      const t = await session.eval("document.body.innerText");
      return t.includes("散客开单");
    }, 15000);
    const posCheck = await session.eval(`(() => {
      const t = document.body.innerText;
      return {
        hasGuest: t.includes("散客开单"),
        hasChangeBtn: t.includes("更换会员"),
        hasOldHint: t.includes("姓名/宠物名/手机号（可散客开单）"),
        hasOldSearch: !!document.querySelector('[data-slot="combobox"]'),
        clearBtnCount: [...document.querySelectorAll('button[aria-label^="转散客"]')].length,
      };
    })()`);
    assert.check("收银台已移除更换会员按钮且保留散客开单", () => {
      assert.ok(posCheck.hasGuest, "缺少散客开单状态");
      assert.eq(posCheck.hasChangeBtn, false, "仍存在更换会员按钮");
      assert.eq(posCheck.hasOldHint, false);
      assert.eq(posCheck.hasOldSearch, false);
      // 散客状态下不应出现 × 清除按钮（换人走顶栏 Ctrl+K）
      assert.eq(posCheck.clearBtnCount, 0, JSON.stringify(posCheck));
    });

    // 载入会员（面板默认动作 Enter 即载入收银台）
    await session.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      modifiers: 2,
      key: "k",
      code: "KeyK",
      windowsVirtualKeyCode: 75,
    });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "k", code: "KeyK", windowsVirtualKeyCode: 75 });
    await waitFor(async () => {
      return await session.eval(`!!document.querySelector('[role="combobox"]')`);
    }, 8000);
    await setComboboxValue(session, PHONE);
    await waitFor(async () => {
      return await session.eval(`!!document.querySelector('[id^="member-lookup-option-"]')`);
    }, 10000);
    await dispatchKey(session, "Enter", "Enter");
    await waitFor(async () => {
      const t = await session.eval("document.body.innerText");
      return t.includes(NAME) && t.includes("收银台");
    }, 10000);
    const boundCheck = await session.eval(`(() => {
      const t = document.body.innerText;
      return {
        hasMember: t.includes(${JSON.stringify(NAME)}),
        clearBtn: [...document.querySelectorAll('button[aria-label^="转散客"]')].length,
      };
    })()`);
    assert.check("载入收银台后会员卡出现 × 清除入口", () => {
      assert.ok(boundCheck.hasMember, "会员未载入收银台");
      assert.eq(boundCheck.clearBtn, 1, JSON.stringify(boundCheck));
    });

    // × 清除：清单为空时直接转散客（无需确认弹窗）
    await session.eval(`(() => {
      const b = document.querySelector('button[aria-label^="转散客"]');
      b?.click();
      return true;
    })()`);
    await waitFor(async () => {
      const t = await session.eval("document.body.innerText");
      return t.includes("散客开单");
    }, 8000);
    assert.check("× 清除走既有逻辑成功转散客", () => {
      assert.ok(true);
    });

    // 6. 全站提示顺序
    for (const [route, expected] of [
      ["/members", "搜索姓名 / 宠物名 / 手机号 / 微信号"],
      ["/appointments", "搜索会员：姓名 / 宠物名 / 手机号 / 微信号（选填，可散客预约）"],
      ["/boarding", "搜索会员：姓名 / 宠物名 / 手机号 / 微信号"],
    ]) {
      await session.eval(`location.href = '${route}/'`);
      await waitFor(async () => {
        const p = await session.eval("location.pathname");
        return p.startsWith(route);
      }, 15000).catch(() => {});
      if (route === "/appointments" || route === "/boarding") {
        const btnText = route === "/appointments" ? "新建预约" : "入住登记";
        await new Promise((r) => setTimeout(r, 900));
        await waitFor(async () => {
          return await session.eval(`(() => {
            const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim().includes('${btnText}'));
            if (!b) return false;
            b.click();
            return true;
          })()`);
        }, 15000).catch(() => {});
      }
      await waitFor(async () => {
        const p = await session.eval("location.pathname");
        return p.startsWith(route);
      }, 15000).catch(() => {});
      await waitFor(async () => {
        return await session.eval(`[...document.querySelectorAll('input')].some(i => i.placeholder === ${JSON.stringify(expected)})`);
      }, 15000).catch(() => {});
      let found = await session.eval(`[...document.querySelectorAll('input')].some(i => i.placeholder === ${JSON.stringify(expected)})`);
      if (!found && route === "/appointments") {
        await session.eval(`(() => {
          const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim().includes('新建预约'));
          b?.click();
          return true;
        })()`);
        await new Promise((r) => setTimeout(r, 900));
        found = await session.eval(`[...document.querySelectorAll('input')].some(i => i.placeholder === ${JSON.stringify(expected)})`);
      }
      if (!found) {
        const dbg = await session.eval(`({path:location.pathname,inputs:[...document.querySelectorAll('input')].map(i=>i.placeholder),btns:[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('新建预约')).map(b=>b.textContent.trim())})`);
        console.log(`  · debug ${route}:`, JSON.stringify(dbg));
      }
      assert.check(`${route} 搜索提示顺序统一`, () => assert.eq(found, true));
    }

    console.log(`\n查档 UI 实测：${assert.state.passed} 通过，${assert.state.failures.length} 失败`);
    if (assert.state.failures.length > 0) {
      for (const f of assert.state.failures) console.log(`  ✗ ${f}`);
      process.exitCode = 1;
    } else {
      console.log("全部通过 ✓\n");
    }
  } finally {
    session.close();
    child.kill();
    await new Promise((r) => setTimeout(r, 600));
  }
}

void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
