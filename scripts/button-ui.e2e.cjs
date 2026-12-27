// 按钮组件 v0.3 真实 Electron + CDP 专项实测。
// 前置：npm run build && npm run esbuild:electron && npm run electron:prepare
// 跑法：node scripts/button-ui.e2e.cjs

const { launchAndLogin, switchTheme, sleep, createAssert, AUDIT_HELPERS } = require("./ui-e2e-lib.cjs");

const PORT = 9337;
const CDP = "Input.dispatchMouseEvent";

// 覆盖 ui-e2e-lib 的 parseColor：支持 Tailwind v4 color-mix 产出的 oklch() 颜色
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

async function main() {
  const { session, child } = await launchAndLogin(PORT);
  await session.send("Page.bringToFront");
  const assert = createAssert();
  try {
    // 进入收银台（含结算主按钮与全类型按钮）
    await session.eval(`(() => { location.href = '/pos'; return true; })()`);
    await sleep(2500);
    await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(400);

    const info = await session.eval(`(() => {
      const all = [...document.querySelectorAll('button')];
      const ours = all.filter(b => b.getAttribute('data-slot') === 'button');
      const slots = document.querySelectorAll('.petera-button-content');
      // 豁免：Tabs 的 role=tab、Base UI 库触发部件（带 data-slot 或自定义触发类）；
      // 带 petera-button 类的元素均走 Button 内核（render 合并时 data-slot 可能被库覆盖）
      const exempt = b => b.getAttribute('role') === 'tab' || b.classList.contains('petera-button') ||
        b.hasAttribute('data-slot') || b.className.includes('group/date-picker') || b.className.includes('cursor-help');
      const foreign = all.filter(b => b.getAttribute('data-slot') !== 'button' && !exempt(b));
      return {
        total: all.length,
        ours: ours.length,
        oursByClass: all.filter(b => b.classList.contains('petera-button')).length,
        foreign: foreign.map(b => (b.className || '').slice(0, 80)),
        libraryTriggers: all.filter(b => b.getAttribute('data-slot') !== 'button' && exempt(b) && !b.classList.contains('petera-button')).length,
        slots: slots.length,
        stable: document.querySelectorAll('.petera-button-content[data-stable-width="true"]').length,
      };
    })()`);
    console.log("  · 按钮盘点:", JSON.stringify(info));

    assert.check("所有业务按钮均由 Button 组件输出（库触发部件除外）", () => {
      assert.eq(info.foreign.length, 0, "非 Button 业务按钮");
      assert.ok(info.oursByClass >= info.ours, "Button 内核类名数量");
    });
    assert.check("内容槽常驻 DOM 生效（三槽结构存在）", () => {
      assert.ok(info.slots > 0, "内容槽");
    });
    assert.check("结算按钮启用 stableWidth 防布局抖动", () => {
      assert.ok(info.stable >= 1, "stableWidth 槽");
    });

    // 选一个视口内、可见、可下压的 Button 作为探针
    const pick = `(() => {
      const list = [...document.querySelectorAll('.petera-button')].filter(x => {
        const r = x.getBoundingClientRect();
        return !x.disabled && r.width > 20 && r.height > 10 &&
          r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
          x.getAttribute('data-press-feedback') !== 'false' && !x.hasAttribute('aria-haspopup');
      });
      const b = list[0];
      if (!b) return null;
      document.querySelectorAll('[data-probe="1"]').forEach(x => x.removeAttribute('data-probe'));
      b.setAttribute('data-probe', '1');
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: b.innerText.slice(0, 20) };
    })()`;
    let pos = await session.eval(pick);
    console.log("  · 探针按钮:", JSON.stringify(pos));
    if (!pos) throw new Error("未找到视口内可下压按钮");

    const transition = await session.eval(`(() => {
      const b = document.querySelector('[data-probe="1"]');
      const cs = getComputedStyle(b);
      return { prop: cs.transitionProperty, dur: cs.transitionDuration };
    })()`);
    assert.check("过渡包含 transform 与尺寸/颜色属性", () => {
      assert.ok(transition.prop.includes("transform"), "transform 过渡");
      assert.ok(transition.prop.includes("background-color"), "颜色过渡");
      assert.ok(transition.prop.includes("width"), "尺寸过渡");
    });
    assert.check("标准过渡时长 180ms", () => {
      assert.ok(transition.dur.includes("0.18s"), `transition-duration=${transition.dur}`);
    });

    // 真实鼠标按下：验证下压 1px（不使用缩放）；Electron 窗口焦点偶发抖动，最多重试 3 次
    let activeState = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await session.send("Page.bringToFront");
      pos = await session.eval(pick);
      if (!pos) continue;
      await session.send(CDP, { type: "mouseMoved", x: pos.x, y: pos.y });
      await session.send(CDP, { type: "mousePressed", x: pos.x, y: pos.y, button: "left", clickCount: 1 });
      await sleep(300);
      activeState = await session.eval(`(() => {
        const b = document.querySelector('[data-probe="1"]');
        const cs = getComputedStyle(b);
        const hit = document.elementFromPoint(${pos.x}, ${pos.y});
        return { transform: cs.transform, translate: cs.translate, dur: cs.transitionDuration, active: b.matches(':active'), hitProbe: !!hit && (hit === b || b.contains(hit)) };
      })()`);
      if (activeState.active) break;
      await session.send(CDP, { type: "mouseReleased", x: pos.x, y: pos.y, button: "left", clickCount: 1 });
      await sleep(200);
    }
    await session.send(CDP, { type: "mouseReleased", x: pos.x, y: pos.y, button: "left", clickCount: 1 });
    await sleep(250);
    const idleState = await session.eval(`getComputedStyle(document.querySelector('[data-probe="1"]')).transform`);

    console.log("  · 按下态:", JSON.stringify(activeState), "松开态:", idleState);
    assert.check("按下下压 1px、无缩放（matrix 缩放分量为 1）", () => {
      assert.ok(activeState.transform.includes("1, 0, 0, 1, 0, 1"), `transform=${activeState.transform}`);
    });
    assert.check("按下时长切为 120ms", () => {
      assert.ok(activeState.dur.includes("0.12s"), `duration=${activeState.dur}`);
    });
    assert.check("松开后位移复位", () => {
      assert.ok(idleState === "none" || idleState.includes("0, 0)") || idleState === "matrix(1, 0, 0, 1, 0, 0)", `idle transform=${idleState}`);
    });

    // 禁用态不产生下压
    const disabledPos = await session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button[disabled]')].find(x => {
        const r = x.getBoundingClientRect();
        return r.width > 20 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      });
      if (!b) return null;
      b.setAttribute('data-disabled-probe', '1');
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (disabledPos) {
      await session.send(CDP, { type: "mousePressed", x: disabledPos.x, y: disabledPos.y, button: "left", clickCount: 1 });
      await sleep(180);
      const dTransform = await session.eval(`getComputedStyle(document.querySelector('[data-disabled-probe="1"]')).transform`);
      await session.send(CDP, { type: "mouseReleased", x: disabledPos.x, y: disabledPos.y, button: "left", clickCount: 1 });
      assert.check("禁用态不产生下压位移", () => {
        assert.ok(dTransform === "none" || !dTransform.includes("0, 1)"), `disabled transform=${dTransform}`);
      });
    }

    // 对比度审计：浅色 + 深色
    for (const mode of ["light", "dark"]) {
      await switchTheme(session, mode, "/pos");
      const btnBad = await session.eval(`(() => {
        ${AUDIT_HELPERS}
        ${OKLCH_PARSE}
        const out = [];
        for (const b of document.querySelectorAll('.petera-button')) {
          const slot = b.querySelector('.petera-button-slot[data-active="true"]') || b;
          const r = slot.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = getComputedStyle(slot);
          if (parseFloat(cs.opacity) < 0.5) continue;
          const fg = parseColor(cs.color);
          const bg = effectiveBg(b);
          const cr = ratio(over(fg, bg), bg);
          const size = parseFloat(cs.fontSize);
          const weight = parseInt(cs.fontWeight, 10) || 400;
          const need = (size >= 24 || (size >= 18.66 && weight >= 700)) ? 3 : 4.5;
          if (cr < need) out.push({ text: b.innerText.trim().slice(0, 20), ratio: Math.round(cr * 100) / 100, need, fg: cs.color, bg: 'rgb(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + ')', disabled: b.disabled });
        }
        return out;
      })()`);
      const primaryRatio = await session.eval(`(() => {
        ${AUDIT_HELPERS}
        ${OKLCH_PARSE}
        const b = [...document.querySelectorAll('.petera-button')].find(x => x.className.includes('color-mix') || x.className.includes('bg-primary'));
        if (!b) return null;
        const slot = b.querySelector('.petera-button-slot[data-active="true"]') || b;
        const cs = getComputedStyle(slot);
        const fg = parseColor(cs.color);
        const bg = effectiveBg(b);
        return { ratio: Math.round(ratio(over(fg, bg), bg) * 100) / 100, bg: effectiveBg(b), bgComputed: getComputedStyle(b).backgroundColor, fg: cs.color, cls: b.className.slice(0, 200) };
      })()`);
      console.log(`  · ${mode} 主题按钮对比度不达标:`, JSON.stringify(btnBad), "主按钮对比度:", primaryRatio);
      assert.check(`${mode} 主题可用按钮文字对比度 ≥ 4.5:1`, () => {
        const actionable = btnBad.filter((x) => !x.disabled);
        assert.eq(actionable.length, 0, `${mode} 主题低对比度按钮`);
      });
      assert.check(`${mode} 主题主按钮对比度 ≥ 4.5:1`, () => {
        assert.ok(primaryRatio !== null && primaryRatio.ratio >= 4.5, `主按钮对比度=${JSON.stringify(primaryRatio)}`);
      });
    }

    // reduced-motion 降级（切主题后重新定位探针）
    await session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await sleep(200);
    const rmPos = await session.eval(pick);
    await session.send(CDP, { type: "mouseMoved", x: rmPos.x, y: rmPos.y });
    await session.send(CDP, { type: "mousePressed", x: rmPos.x, y: rmPos.y, button: "left", clickCount: 1 });
    await sleep(180);
    const rmTransform = await session.eval(`getComputedStyle(document.querySelector('[data-probe="1"]')).transform`);
    await session.send(CDP, { type: "mouseReleased", x: rmPos.x, y: rmPos.y, button: "left", clickCount: 1 });
    assert.check("prefers-reduced-motion 下不下压", () => {
      assert.ok(rmTransform === "none" || !rmTransform.includes("0, 1)"), `reduced transform=${rmTransform}`);
    });

    // ---------- 走查反馈专项回归 ----------
    // 1) 支出管理「记录支出」与收银台「结算收银」尺寸一致
    const settleH = await session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.includes('结算收银'));
      return b ? Math.round(b.getBoundingClientRect().height) : null;
    })()`);
    await session.eval(`(() => { location.href = '/finance'; return true; })()`);
    await sleep(2200);
    const expenseH = await session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.includes('记录支出'));
      return b ? Math.round(b.getBoundingClientRect().height) : null;
    })()`);
    console.log("  · 尺寸对比: 结算收银", settleH, "记录支出", expenseH);
    assert.check("记录支出与结算收银尺寸一致（40px）", () => {
      assert.eq(expenseH, settleH, "按钮高度");
      assert.eq(expenseH, 40, "高度");
    });

    // 2) 新建会员弹窗「取消」按钮 hover 无灰底、无阴影
    await session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '新建会员');
      if (b) b.click();
      return true;
    })()`);
    await sleep(800);
    const cancelProbe = async () => session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button')].find(x => {
        const r = x.getBoundingClientRect();
        return x.innerText.trim() === '取消' && r.width > 0 && r.height > 0;
      });
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), cls: b.className.slice(0, 100) };
    })()`);
    const cancelPos = await cancelProbe();
    let cancelHover = null;
    if (cancelPos) {
      await session.send(CDP, { type: "mouseMoved", x: cancelPos.x, y: cancelPos.y });
      await sleep(250);
      cancelHover = await session.eval(`(() => {
        const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '取消' && x.getBoundingClientRect().width > 0);
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, shadow: cs.boxShadow };
      })()`);
      await session.send(CDP, { type: "mouseMoved", x: 0, y: 0 });
      console.log("  · 取消按钮 hover:", JSON.stringify(cancelHover));
    }
    assert.check("新建会员弹窗取消按钮为可见实底（secondary）且无阴影", () => {
      assert.ok(cancelHover, "取消按钮");
      assert.ok(!/rgba\(0, 0, 0, 0\)|transparent/.test(cancelHover.bg), `取消按钮应有可见底色，实际=${cancelHover.bg}`);
      assert.eq(cancelHover.shadow, "none", "boxShadow");
    });

    // 3) 支付方式「清空 / 全额」hover 无灰底块（纯文本操作）
    await session.eval(`(() => { location.href = '/pos'; return true; })()`);
    await sleep(2200);
    const clearPos = await session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '清空');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    let clearHover = null;
    if (clearPos) {
      await session.send(CDP, { type: "mouseMoved", x: clearPos.x, y: clearPos.y });
      await sleep(250);
      clearHover = await session.eval(`(() => {
        const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '清空');
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, shadow: cs.boxShadow, color: cs.color };
      })()`);
      console.log("  · 清空按钮 hover:", JSON.stringify(clearHover));
    }
    assert.check("支付方式「清空」hover 无灰底块（纯文本操作）", () => {
      assert.ok(clearHover, "清空按钮");
      assert.ok(/rgba\(0, 0, 0, 0\)|transparent/.test(clearHover.bg), `hover bg=${clearHover.bg}`);
      assert.eq(clearHover.shadow, "none", "boxShadow");
    });

    // ---------- 顶栏单一图标按钮一致性（提醒中心 vs 明暗切换） ----------
    const topIcons = await session.eval(`(() => {
      const pick = (sel) => [...document.querySelectorAll('.petera-button')].find(b => b.querySelector(sel));
      const theme = pick('.lucide-moon, .lucide-sun');
      const bell = pick('.lucide-bell');
      const info = (el) => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, shift: cs.translate, w: Math.round(r.width), h: Math.round(r.height), radius: cs.borderRadius, bg: cs.backgroundColor, color: cs.color, border: cs.borderWidth, shellNudge: el.classList.contains('reminder-bell-nudge') };
      };
      return { theme: info(theme), bell: info(bell) };
    })()`);
    console.log("  · 顶栏图标按钮:", JSON.stringify(topIcons));
    assert.check("提醒中心与明暗切换为同一形态的单一图标按钮（真 button / 32px / 同圆角同色）", () => {
      assert.ok(topIcons.theme && topIcons.bell, "两个按钮均存在");
      assert.eq(topIcons.bell.tag, "BUTTON", "提醒中心应为原生 button");
      assert.eq(topIcons.bell.tag, topIcons.theme.tag, "元素类型一致");
      assert.eq(topIcons.bell.w, topIcons.theme.w, "宽度一致");
      assert.eq(topIcons.bell.h, topIcons.theme.h, "高度一致");
      assert.eq(topIcons.bell.h, 32, "高度 32px");
      assert.eq(topIcons.bell.radius, topIcons.theme.radius, "圆角一致");
      assert.eq(topIcons.bell.bg, topIcons.theme.bg, "底色一致");
      assert.eq(topIcons.bell.color, topIcons.theme.color, "图标色一致");
      assert.ok(!topIcons.bell.shellNudge, "提醒跳动动画不得挂在按钮外壳");
    });

    // ---------- 行内操作按钮组一致性（购物车已选服务行） ----------
    const added = await session.eval(`(() => {
      const card = [...document.querySelectorAll('.petera-button.shadow-card')].find(b => {
        const r = b.getBoundingClientRect();
        return !b.disabled && r.width > 60 && r.height > 40 && b.innerText.includes('¥');
      });
      if (!card) return 'no-card';
      card.click();
      return 'clicked';
    })()`);
    await sleep(700);
    const lineInfo = await session.eval(`(() => {
      const pick = (re) => {
        const el = [...document.querySelectorAll('.petera-button')].find(b => re.test((b.getAttribute('title') || '') + ' ' + (b.getAttribute('aria-label') || '')));
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const cls = el.className;
        // 注意：buttonVariants 基类含 aria-invalid:border-destructive，不能用 border-destructive 判 danger
        return { w: Math.round(r.width), h: Math.round(r.height), border: parseFloat(cs.borderTopWidth), kind: cls.includes('hover:bg-destructive/10') ? 'danger' : (cls.includes('border-border') ? 'outline' : 'other') };
      };
      return { price: pick(/改价/), discount: pick(/折扣/), dec: pick(/减少数量/), inc: pick(/增加数量/), del: pick(/移除该条目/) };
    })()`);
    console.log("  · 行内操作组:", "added=" + added, JSON.stringify(lineInfo));
    assert.check("已选服务行内按钮组统一 outline 方形（删除为 danger），无 text 混用", () => {
      if (added !== "clicked" || !lineInfo.del) {
        console.log("    (跳过：当前无目录卡片可加入购物车)");
        return;
      }
      for (const k of ["price", "discount", "dec", "inc", "del"]) {
        assert.ok(lineInfo[k], `${k} 按钮存在`);
        assert.eq(lineInfo[k].h, 32, `${k} 高度`);
        assert.eq(lineInfo[k].w, 32, `${k} 宽度`);
        assert.ok(lineInfo[k].border > 0, `${k} 应有描边`);
      }
      assert.eq(lineInfo.del.kind, "danger", "删除应为 danger 描边");
      assert.eq(lineInfo.dec.kind, "outline", "减少应为 outline");
      assert.eq(lineInfo.inc.kind, "outline", "增加应为 outline");
    });

    // ---------- 提醒中心角标：以按钮本体为包含块（不得缩到图标内遮挡按钮） ----------
    const badgeGeo = await session.eval(`(() => {
      const bell = [...document.querySelectorAll('.petera-button')].find(b => b.querySelector('.lucide-bell'));
      if (!bell) return null;
      const slot = bell.querySelector('.petera-button-slot[data-active="true"]');
      const s = document.createElement('span');
      s.id = 'probe-badge';
      s.className = 'absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground';
      s.textContent = '3';
      slot.appendChild(s);
      const br = bell.getBoundingClientRect();
      const sr = s.getBoundingClientRect();
      const res = {
        bellLeft: Math.round(br.left), bellTop: Math.round(br.top), bellW: Math.round(br.width),
        badgeLeftRel: Math.round(sr.left - br.left), badgeTopRel: Math.round(sr.top - br.top),
        badgeRightOver: Math.round(sr.right - br.right), badgeW: Math.round(sr.width),
        slotTransform: getComputedStyle(slot).transform,
      };
      s.remove();
      return res;
    })()`);
    console.log("  · 提醒角标几何:", JSON.stringify(badgeGeo));
    assert.check("提醒角标相对按钮右上角定位（不缩进图标内遮挡按钮）", () => {
      assert.ok(badgeGeo, "铃铛按钮存在");
      assert.eq(badgeGeo.slotTransform, "none", "激活槽不得有 transform（否则成为包含块）");
      assert.ok(badgeGeo.badgeLeftRel >= Math.round(badgeGeo.bellW / 2), `角标 left=${badgeGeo.badgeLeftRel} 应位于按钮右半区`);
      assert.ok(badgeGeo.badgeRightOver >= 0, `角标应贴/溢出按钮右沿，实际=${badgeGeo.badgeRightOver}`);
      assert.ok(badgeGeo.badgeTopRel <= 0, `角标应贴按钮上沿（top=${badgeGeo.badgeTopRel}）`);
    });

    console.log(`\n按钮专项实测：${assert.state.passed} 通过，${assert.state.failures.length} 失败`);
    for (const f of assert.state.failures) console.error("  ✗ " + f);
    process.exitCode = assert.state.failures.length ? 1 : 0;
  } finally {
    child.kill("SIGTERM");
    setTimeout(() => process.exit(process.exitCode || 0), 300);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
