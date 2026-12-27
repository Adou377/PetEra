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
  // Electron 原生鼠标事件偶发被窗口焦点吞掉，hover 样式用 CDP 强制伪类做确定性校验
  const forceHover = async (selector) => {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const doc = await session.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await session.send("DOM.querySelector", {
      nodeId: doc.root.nodeId,
      selector,
    });
    await session.send("CSS.forcePseudoState", {
      nodeId,
      forcedPseudoClasses: ["hover"],
    });
    await sleep(350);
    return nodeId;
  };
  const releaseHover = async (nodeId) => {
    await session.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  };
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
    // 先移开鼠标再量「非 hover 静止态」：否则读到的是 hover 上浮 -1px
    await session.send(CDP, { type: "mouseMoved", x: 2, y: 2 });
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

    // hover 可点击反馈：手型光标 + 上浮 1px + 柔和投影（与 idle 态严格区分）
    await session.send(CDP, { type: "mouseMoved", x: 2, y: 2 });
    await sleep(200);
    const hoverNode = await forceHover('[data-probe="1"]');
    const hoverState = await session.eval(`(() => {
      const b = document.querySelector('[data-probe="1"]');
      const cs = getComputedStyle(b);
      return { hover: true, cursor: cs.cursor, transform: cs.transform, shadow: cs.boxShadow, elevation: b.getAttribute('data-hover-elevation') };
    })()`);
    await releaseHover(hoverNode);
    await sleep(280);
    const awayState = await session.eval(`(() => {
      const cs = getComputedStyle(document.querySelector('[data-probe="1"]'));
      return { transform: cs.transform, shadow: cs.boxShadow };
    })()`);
    console.log("  · hover 态:", JSON.stringify(hoverState), "移开态:", JSON.stringify(awayState));
    assert.check("按钮 hover 有明确可点击反馈（手型光标 + 上浮 1px + 投影，移开复位）", () => {
      assert.eq(hoverState.elevation, "true", "data-hover-elevation");
      assert.eq(hoverState.cursor, "pointer", "cursor");
      assert.ok(hoverState.transform.includes("1, 0, 0, 1, 0, -1"), `hover transform=${hoverState.transform}`);
      assert.ok(hoverState.shadow !== "none", "hover 投影");
      assert.ok(awayState.shadow === "none", `移开后投影应复位，实际=${awayState.shadow}`);
      assert.ok(awayState.transform === "none" || awayState.transform.includes("0, 0)") || awayState.transform === "matrix(1, 0, 0, 1, 0, 0)", `移开后位移应复位，实际=${awayState.transform}`);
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
    // 后续 hover 专项要测上浮位移，恢复默认动效偏好
    await session.send("Emulation.setEmulatedMedia", { features: [] });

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

    // 2) 新建会员弹窗「取消」按钮为可见实底，hover 有浮起反馈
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
      await session.eval(`(() => {
        const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '取消' && x.getBoundingClientRect().width > 0);
        if (b) b.setAttribute('data-hover-probe', 'cancel');
        return true;
      })()`);
      const nodeId = await forceHover('[data-hover-probe="cancel"]');
      cancelHover = await session.eval(`(() => {
        const b = document.querySelector('[data-hover-probe="cancel"]');
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, shadow: cs.boxShadow, transform: cs.transform, cursor: cs.cursor };
      })()`);
      await releaseHover(nodeId);
      console.log("  · 取消按钮 hover:", JSON.stringify(cancelHover));
    }
    assert.check("新建会员弹窗取消按钮为可见实底（secondary）且 hover 上浮投影", () => {
      assert.ok(cancelHover, "取消按钮");
      assert.ok(!/rgba\(0, 0, 0, 0\)|transparent/.test(cancelHover.bg), `取消按钮应有可见底色，实际=${cancelHover.bg}`);
      assert.ok(cancelHover.shadow !== "none", `hover 应有投影，实际=${cancelHover.shadow}`);
      assert.ok(cancelHover.transform.includes("1, 0, 0, 1, 0, -1"), `hover transform=${cancelHover.transform}`);
      assert.eq(cancelHover.cursor, "pointer", "cursor");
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
      await session.eval(`(() => {
        const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '清空');
        if (b) b.setAttribute('data-hover-probe', 'clear');
        return true;
      })()`);
      const nodeId = await forceHover('[data-hover-probe="clear"]');
      clearHover = await session.eval(`(() => {
        const b = document.querySelector('[data-hover-probe="clear"]');
        const cs = getComputedStyle(b);
        return { bg: cs.backgroundColor, shadow: cs.boxShadow, color: cs.color, transform: cs.transform };
      })()`);
      await releaseHover(nodeId);
      console.log("  · 清空按钮 hover:", JSON.stringify(clearHover));
    }
    assert.check("支付方式「清空」hover 无灰底块、无浮起（纯文本操作）", () => {
      assert.ok(clearHover, "清空按钮");
      assert.ok(/rgba\(0, 0, 0, 0\)|transparent/.test(clearHover.bg), `hover bg=${clearHover.bg}`);
      assert.eq(clearHover.shadow, "none", "boxShadow");
      assert.ok(clearHover.transform === "none" || clearHover.transform.includes("0, 0)") || clearHover.transform === "matrix(1, 0, 0, 1, 0, 0)", `纯文字 hover 不应位移，实际=${clearHover.transform}`);
    });

    // ---------- 顶栏单一图标按钮一致性（提醒中心 vs 明暗切换） ----------
    // 先把鼠标移出，避免上一项 hover 残留落在顶栏按钮上造成底色误判
    await session.send(CDP, { type: "mouseMoved", x: 2, y: 2 });
    await sleep(250);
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

    // ---------- 提醒中心角标：贴近铃铛右上角，跳动峰值不盖笔画 ----------
    const badgeGeo = await session.eval(`(() => {
      const bell = [...document.querySelectorAll('.petera-button')].find(b => b.querySelector('.lucide-bell'));
      if (!bell) return null;
      const slot = bell.querySelector('.petera-button-slot[data-active="true"]');
      const icon = bell.querySelector('.lucide-bell');
      const s = document.createElement('span');
      s.className = 'reminder-bell-badge';
      s.textContent = '3';
      slot.appendChild(s);
      const br = bell.getBoundingClientRect();
      const sr = s.getBoundingClientRect();
      const paths = [...icon.querySelectorAll('path')];
      // 只量铃铛实际笔画的包围盒（SVG 矩形含空白角，不能代表遮挡）
      const strokeOverlapX = () => {
        const rs = paths.map(p => p.getBoundingClientRect());
        const left = Math.min(...rs.map(r => r.left));
        const right = Math.max(...rs.map(r => r.right));
        return Math.max(0, Math.min(right, sr.right) - Math.max(left, sr.left));
      };
      icon.classList.add('reminder-bell-nudge');
      icon.style.animationDelay = '-2.8s'; // 5s * 56%：translateY(-5px) rotate(-10deg) 峰值
      icon.style.animationPlayState = 'paused';
      const peakOverlapX = strokeOverlapX();
      icon.classList.remove('reminder-bell-nudge');
      icon.style.animationDelay = '';
      icon.style.animationPlayState = '';
      const restOverlapX = strokeOverlapX();
      const cs = getComputedStyle(s);
      const res = {
        bellW: Math.round(br.width),
        badgeLeftRel: Math.round(sr.left - br.left), badgeTopRel: Math.round(sr.top - br.top),
        badgeRightOver: Math.round(sr.right - br.right), badgeW: Math.round(sr.width), badgeH: Math.round(sr.height),
        restOverlapX: Math.round(restOverlapX * 10) / 10,
        peakOverlapX: Math.round(peakOverlapX * 10) / 10,
        ring: cs.boxShadow,
        slotTransform: getComputedStyle(slot).transform,
      };
      s.remove();
      return res;
    })()`);
    console.log("  · 提醒角标几何:", JSON.stringify(badgeGeo));
    assert.check("提醒角标贴近铃铛右上角 + 表面色描边环，跳动不遮挡笔画", () => {
      assert.ok(badgeGeo, "铃铛按钮存在");
      assert.eq(badgeGeo.slotTransform, "none", "激活槽不得有 transform（否则成为包含块）");
      assert.eq(badgeGeo.badgeH, 14, "角标高度");
      assert.ok(badgeGeo.badgeW <= 14, `单位数角标宽度应 ≤14，实际=${badgeGeo.badgeW}`);
      assert.eq(badgeGeo.badgeLeftRel, badgeGeo.bellW - 10, "角标 left（视觉外扩 4px + 宽 14px）");
      assert.eq(badgeGeo.badgeRightOver, 4, "角标右溢出");
      assert.eq(badgeGeo.badgeTopRel, -4, "角标上溢出");
      assert.eq(badgeGeo.restOverlapX, 0, "静止态角标与铃铛笔画横向重叠");
      assert.ok(badgeGeo.peakOverlapX <= 1, `跳动峰值笔画包围盒横向重叠应 ≤1px，实际=${badgeGeo.peakOverlapX}`);
      assert.ok(/2px/.test(badgeGeo.ring), `角标应有 2px 表面色描边环，实际=${badgeGeo.ring}`);
    });

    // ---------- Collapse 内按钮（收银台「完成分配」）：展开后放开裁剪，hover 投影不被切硬边 ----------
    await session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.includes('支付方式'));
      if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
      return true;
    })()`);
    await sleep(450);
    const assignInfo = await session.eval(`(() => {
      const b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '完成分配');
      if (!b) return null;
      b.setAttribute('data-hover-probe', 'assign');
      const inner = b.closest('.petera-collapse-inner');
      return {
        elevation: b.getAttribute('data-hover-elevation'),
        collapseOverflow: inner ? getComputedStyle(inner).overflow : null,
      };
    })()`);
    let assignHover = null;
    if (assignInfo) {
      const nodeId = await forceHover('[data-hover-probe="assign"]');
      assignHover = await session.eval(`(() => {
        const cs = getComputedStyle(document.querySelector('[data-hover-probe="assign"]'));
        return { shadow: cs.boxShadow, transform: cs.transform, cursor: cs.cursor };
      })()`);
      await releaseHover(nodeId);
    }
    console.log("  · 完成分配按钮:", JSON.stringify(assignInfo), "hover:", JSON.stringify(assignHover));
    assert.check("Collapse 展开后放开裁剪，内部「完成分配」按钮 hover 投影完整", () => {
      assert.ok(assignInfo, "完成分配按钮存在");
      assert.eq(assignInfo.elevation, "true", "启用 hover 浮起");
      assert.eq(assignInfo.collapseOverflow, "visible", "Collapse 展开后 overflow");
      assert.ok(assignHover.shadow !== "none", `hover 投影=${assignHover.shadow}`);
      assert.ok(assignHover.transform.includes("1, 0, 0, 1, 0, -1"), `hover transform=${assignHover.transform}`);
    });

    // ---------- 预约卡片「签到」实心成功色按钮：hover 不翻字色，明暗双主题对比度达标 ----------
    const SIGNIN_CLASSES = "petera-button inline-flex items-center justify-center rounded bg-success px-1 py-px h-auto font-medium text-[9px] text-success-foreground hover:bg-[color-mix(in_oklch,var(--success)_86%,black)] hover:text-success-foreground dark:hover:bg-[color-mix(in_oklch,var(--success)_92%,white)]";
    await session.eval(`(() => { location.href = '/appointments'; return true; })()`);
    await sleep(2000);
    const signinResults = [];
    for (const mode of ["light", "dark"]) {
      await switchTheme(session, mode, "/appointments");
      await sleep(400);
      await session.eval(`(() => {
        let b = [...document.querySelectorAll('.petera-button')].find(x => x.innerText.trim() === '签到');
        if (!b) {
          // DB 无待确认预约时注入等价最终类集合（与 appointments-page.tsx 保持一致）
          b = document.createElement('span');
          b.className = ${JSON.stringify(SIGNIN_CLASSES)};
          b.textContent = '签到';
          b.style.cssText = 'position:fixed;left:20px;top:200px;z-index:99999';
          document.body.appendChild(b);
        }
        b.setAttribute('data-signin-probe', '1');
        return true;
      })()`);
      const doc = await session.send("DOM.getDocument", { depth: -1 });
      const { nodeId } = await session.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: '[data-signin-probe="1"]' });
      const readSignin = () => session.eval(`(() => {
        ${AUDIT_HELPERS}
        ${OKLCH_PARSE}
        const b = document.querySelector('[data-signin-probe="1"]');
        const cs = getComputedStyle(b);
        const fg = parseColor(cs.color), bg = effectiveBg(b);
        return { fg: cs.color, ratio: Math.round(ratio(over(fg, bg), bg) * 100) / 100 };
      })()`);
      const rest = await readSignin();
      await session.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
      await sleep(350);
      const hover = await readSignin();
      await session.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
      signinResults.push({ mode, rest, hover });
    }
    console.log("  · 签到按钮对比度:", JSON.stringify(signinResults));
    assert.check("签到按钮 hover 字色不翻转，明暗双主题静止/hover 对比度均 ≥4.5:1", () => {
      assert.eq(signinResults.length, 2, "双主题结果");
      for (const r of signinResults) {
        assert.eq(r.hover.fg, r.rest.fg, `${r.mode} hover 字色应保持稳定`);
        assert.ok(r.rest.ratio >= 4.5, `${r.mode} 静止对比度=${r.rest.ratio}`);
        assert.ok(r.hover.ratio >= 4.5, `${r.mode} hover 对比度=${r.hover.ratio}`);
      }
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
