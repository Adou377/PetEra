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

    // 全新 userData 首次登录 800ms 后会弹「致用户的一封信」，先关掉，避免遮挡查档面板
    await waitFor(async () => {
      return await session.eval(`(() => {
        const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('我知道了'));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
    }, 6000).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));

    // 1. 顶栏入口：简化文案 + 快捷键徽标（字段罗列移入面板）
    const header = await session.eval(`(() => {
      const b = Array.from(document.querySelectorAll('header button')).find(x => x.textContent.includes('搜索会员 / 宠物'));
      return b ? { text: b.textContent.trim(), aria: b.getAttribute('aria-label') ?? '' } : null;
    })()`);
    assert.check("顶栏入口文案简化且快捷键自适应", () => {
      assert.ok(header, "未找到顶栏查档入口");
      assert.eq(header.text.includes("搜索会员 / 宠物"), true, header.text);
      assert.ok(header.text.includes("Ctrl K"), header.text);
      assert.eq(header.aria, "搜索会员 / 宠物", header.aria);
    });

    // 2. Ctrl+K 唤起查档面板；占位符与空态只提示「搜索会员 / 宠物」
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
    assert.check("查档面板占位符只提示搜索会员 / 宠物", () => {
      assert.eq(placeholder, "搜索会员 / 宠物");
    });
    const panelText = await session.eval(`document.querySelector('[data-slot="dialog-content"]')?.innerText ?? ''`);
    assert.check("空态只提示搜索会员 / 宠物并给出下一步", () => {
      assert.ok(panelText.includes("搜索会员 / 宠物"), `panelText=${JSON.stringify(panelText)}`);
      assert.eq(panelText.includes("手机号"), false, `panelText=${JSON.stringify(panelText)}`);
      assert.eq(panelText.includes("微信号"), false, `panelText=${JSON.stringify(panelText)}`);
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

    // 5.5 最近查档不复用历史余额快照：充值后回查最新余额，带入收银台也一致
    const memberId = JSON.parse(created).memberId;
    const recharge = async (amountCents, giftCents) =>
      session.eval(`(async () => {
        const r = await window.desktop.api.invoke("member:addBalance", {
          args: { memberId: ${JSON.stringify(memberId)}, amountCents: ${amountCents}, giftCents: ${giftCents} },
          token: localStorage.getItem("pm.token"),
        });
        return JSON.stringify(r);
      })()`);
    await recharge(100000, 20000); // 1000 本金 + 200 赠送 = 1200
    await recharge(50000, 0);      // 再充 500 → 最新余额 1700
    // 故意写入旧版本完整对象快照（余额 1200），验证兼容旧缓存且不被旧值污染
    await session.eval(`(() => {
      localStorage.setItem("petera.memberLookup.recent", JSON.stringify([
        { id: ${JSON.stringify(memberId)}, name: ${JSON.stringify(NAME)}, balance: 1200, giftBalance: 200 }
      ]));
      return true;
    })()`);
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
    await waitFor(async () => {
      const t = await session.eval(`document.querySelector('[data-slot="dialog-content"]')?.innerText ?? ''`);
      return t.includes("余额 ¥1700.00");
    }, 10000).catch(async () => {
      const dbg = await session.eval(`({
        text: document.querySelector('[data-slot="dialog-content"]')?.innerText ?? '',
        recent: localStorage.getItem("petera.memberLookup.recent")
      })`);
      console.log("  · 最近查档面板诊断:", JSON.stringify(dbg));
      throw new Error("最近查档未显示最新余额");
    });
    const recentText = await session.eval(`document.querySelector('[data-slot="dialog-content"]')?.innerText ?? ''`);
    assert.check("最近查档显示最新余额而非历史快照", () => {
      assert.ok(recentText.includes("余额 ¥1700.00"), recentText);
      assert.ok(recentText.includes("含赠送 ¥200.00"), recentText);
      assert.eq(recentText.includes("余额 ¥1200.00"), false, recentText);
    });
    await dispatchKey(session, "Enter", "Enter");
    await waitFor(async () => {
      const t = await session.eval("document.body.innerText");
      return t.includes("余额 ¥1700.00");
    }, 10000);
    assert.check("从最近查档带入收银台使用最新余额", () => {
      assert.ok(true);
    });

    // 5.6 最近查档 5 位会员全部可见：造满 5 位，测列表不滚动且第 5 行不被裁切
    const recentIds = [memberId];
    for (let i = 2; i <= 5; i++) {
      const phone = `138${String(Math.floor(Math.random() * 90000000) + 10000000)}`;
      const createdExtra = await session.eval(`(async () => {
        const r = await window.desktop.api.invoke("member:create", {
          args: { name: ${JSON.stringify(`实测查档员${i}`)}, phone: ${JSON.stringify(phone)} },
          token: localStorage.getItem("pm.token"),
        });
        return JSON.stringify(r);
      })()`);
      recentIds.push(JSON.parse(createdExtra).memberId);
    }
    await session.eval(`localStorage.setItem("petera.memberLookup.recent", ${JSON.stringify(JSON.stringify(recentIds))})`);
    await session.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      modifiers: 2,
      key: "k",
      code: "KeyK",
      windowsVirtualKeyCode: 75,
    });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 2, key: "k", code: "KeyK", windowsVirtualKeyCode: 75 });
    await waitFor(async () => {
      return await session.eval(`document.querySelectorAll('[id^="member-lookup-option-"]').length === 5`);
    }, 10000);
    const measureRecent = () => session.eval(`(async () => {
      await document.fonts.ready;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const list = document.querySelector('#member-lookup-listbox');
      const opts = [...document.querySelectorAll('[id^="member-lookup-option-"]')];
      const dlg = document.querySelector('[data-slot="dialog-content"]');
      const lb = list.getBoundingClientRect();
      const last = opts[opts.length - 1]?.getBoundingClientRect();
      const db = dlg.getBoundingClientRect();
      return {
        count: opts.length,
        scrollHeight: list.scrollHeight,
        clientHeight: list.clientHeight,
        lastBottom: last?.bottom ?? 0,
        listBottom: lb.bottom,
        dlgBottom: db.bottom,
        winH: window.innerHeight,
      };
    })()`);
    const checkRecentGeometry = (g, label) => {
      assert.eq(g.count, 5, `${label} 行数`);
      assert.ok(g.scrollHeight <= g.clientHeight + 1, `${label} 列表无需滚动 ${JSON.stringify(g)}`);
      assert.ok(g.lastBottom <= g.listBottom + 1, `${label} 第 5 行被裁切 ${JSON.stringify(g)}`);
      assert.ok(g.dlgBottom <= g.winH - 1, `${label} 弹窗超出视口 ${JSON.stringify(g)}`);
    };
    const geomDefault = await measureRecent();
    assert.check("最近查档 5 位会员完整展示（默认窗口）", () => checkRecentGeometry(geomDefault, "默认窗口"));
    // 模拟最小允许窗口的 700px 视口高度再测一次，确认最小尺寸下也能完整展示
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1500, height: 700, deviceScaleFactor: 1, mobile: false,
    });
    await new Promise((r) => setTimeout(r, 400));
    const geomMin = await measureRecent();
    assert.check("最近查档 5 位会员完整展示（700px 最小视口）", () => checkRecentGeometry(geomMin, "最小视口"));
    await session.send("Emulation.clearDeviceMetricsOverride");
    await dispatchKey(session, "Escape", "Escape");

    // 6. 全站提示顺序（只提示搜索会员 / 宠物，四字段检索能力不变）
    for (const [route, expected] of [
      ["/members", "搜索会员 / 宠物"],
      ["/appointments", "搜索会员 / 宠物（选填，可散客预约）"],
      ["/boarding", "搜索会员 / 宠物"],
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
