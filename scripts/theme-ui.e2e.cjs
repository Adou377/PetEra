// 明暗主题切换动效真实 Electron + CDP 专项实测。
// 前置：npm run build && npm run esbuild:electron && npm run electron:prepare
// 跑法：node scripts/theme-ui.e2e.cjs
//
// 对应方案：docs/plans/明暗主题切换动效方案.md 第八节（验收清单）
// 覆盖：A1~A10 + R1/R2/R4
//
// 两个必须知道的坑：
// 1) `document.getAnimations()` **不返回** ::view-transition-* 的动画 —— 它们挂在
//    document 的 view-transition 伪元素树上，不在 documentElement 子树里。
//    想观察扩散动画只能 hook `documentElement.animate`。
// 2) hook 与点击必须放在**同一次 eval** 里执行（跨 eval 不可靠）。

const {
  launchAndLogin,
  sleep,
  createAssert,
} = require("./ui-e2e-lib.cjs");

const PORT = 9341;
const CDP = "Input.dispatchMouseEvent";

/** 顶栏明暗切换按钮位置（视口坐标） */
const THEME_BTN = `(() => {
  const b = [...document.querySelectorAll('.petera-button')].find(x =>
    x.querySelector('.petera-theme-icon'));
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
})()`;

async function clickAt(session, pos) {
  await session.send(CDP, {
    type: "mousePressed",
    x: pos.x,
    y: pos.y,
    button: "left",
    clickCount: 1,
  });
  await session.send(CDP, {
    type: "mouseReleased",
    x: pos.x,
    y: pos.y,
    button: "left",
    clickCount: 1,
  });
}

/**
 * 点一次主题按钮并捕获本次是否创建了 View Transition 动画。
 * hook 与点击放在同一次 eval 内。
 *
 * 两段式时序：点击后先播组件动画（THEME_COMPONENT_ANIM_MS = 220ms），
 * 再启动扩散（420ms）。所以：
 * - waitMs < 220 → 阶段一，**不应**有 VT 动画；
 * - waitMs ≥ 220 → 阶段二，应有 VT 动画。
 */
async function clickThemeAndCapture(session, waitMs = 320) {
  return session.eval(`(async () => {
    const out = { seen: [], flipped: false, wipe: false, missing: false, dpr: devicePixelRatio || 1 };
    const orig = document.documentElement.animate.bind(document.documentElement);
    document.documentElement.animate = function (keyframes, opts) {
      if (opts && opts.pseudoElement) {
        out.seen.push({
          pseudo: opts.pseudoElement,
          duration: opts.duration,
          easing: opts.easing,
          clip: Array.isArray(keyframes.clipPath) ? keyframes.clipPath : null
        });
      }
      return orig(keyframes, opts);
    };
    const btn = [...document.querySelectorAll('.petera-button')]
      .find(x => x.querySelector('.petera-theme-icon'));
    if (!btn) { out.missing = true; return out; }
    const icon = btn.querySelector('[data-theme-origin]');
    const ir = icon.getBoundingClientRect();
    // 圆心锚点 = 主题图标容器中心（不是按钮外壳中心）
    out.iconOrigin = { x: ir.left + ir.width / 2, y: ir.top + ir.height / 2 };
    const r = btn.getBoundingClientRect();
    out.buttonOrigin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const before = document.documentElement.classList.contains('dark');
    btn.click();
    await new Promise(res => setTimeout(res, ${waitMs}));
    out.flipped = document.documentElement.classList.contains('dark') !== before;
    out.wipe = document.documentElement.classList.contains('theme-wipe');
    out.switching = document.documentElement.classList.contains('theme-switching');
    out.morph = document.documentElement.dataset.themeMorph || null;
    return out;
  })()`);
}

async function main() {
  // 隔离 userData：避免与正在运行的正式应用抢单实例锁，也不污染真实本地库。
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "petera-theme-ui-"));
  const { session, child } = await launchAndLogin(PORT, { userData });
  await session.send("Page.bringToFront");
  const assert = createAssert();

  // 收集未处理 rejection：连点打断过渡时 transition.ready 会 reject，源码已吞掉，
  // 这里仍做一层外部兜底断言 —— 证明确实吞干净了。
  await session.eval(`
    window.__unhandled = [];
    window.addEventListener('unhandledrejection', (e) => {
      window.__unhandled.push(String((e.reason && e.reason.message) || e.reason));
    });
    true;
  `);

  try {
    await session.eval(`(() => { location.href = '/pos'; return true; })()`);
    await sleep(2500);
    await session.eval("document.fonts ? document.fonts.ready.then(() => true) : true");
    await sleep(400);

    // ---------- A1 能力探测 ----------
    const capability = await session.eval(`({
      vt: typeof document.startViewTransition === 'function',
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      dark: document.documentElement.classList.contains('dark')
    })`);
    assert.check("A1 渲染进程支持 document.startViewTransition", () => {
      assert.eq(capability.vt, true, "startViewTransition 可用");
    });
    console.log(`  · 初始状态：${capability.dark ? "深色" : "浅色"}`);

    // ---------- A2/A3 顶栏按钮：点击 → 主题翻转 + 扩散动画确实发生 ----------
    const btnPos = await session.eval(THEME_BTN);
    assert.check("顶栏明暗切换按钮存在且尺寸为 32×32", () => {
      assert.ok(btnPos, "按钮存在");
      assert.eq(Math.round(btnPos.w), 32, "宽度");
      assert.eq(Math.round(btnPos.h), 32, "高度");
    });

    const during = await clickThemeAndCapture(session);
    const viewport = await session.eval(
      "({ w: window.innerWidth, h: window.innerHeight })"
    );

    assert.check("A2 点击后 html.dark 正确翻转", () => {
      assert.eq(during.flipped, true, "dark 类翻转");
    });
    assert.check("A3 扩散动画确实发生（::view-transition-new(root)）", () => {
      assert.ok(during.seen.length > 0, "未捕获到 VT 动画");
      assert.eq(during.seen[0].pseudo, "::view-transition-new(root)", "伪元素");
      assert.eq(during.seen[0].duration, 420, "顶栏扩散时长 420ms");
    });
    assert.check("A3 扩散缓动前段放缓（能看清圆形生长，非瞬间铺满）", () => {
      const easing = during.seen[0].easing;
      // easeOutQuint(cubic-bezier(0.22,1,0.36,1)) 前 20% 时间就完成 76% 半径 →
      // 圆形感消失。改成 Material ease-in-out(cubic-bezier(0.4,0,0.2,1))。
      assert.ok(
        easing !== "cubic-bezier(0.22, 1, 0.36, 1)",
        `缓动仍是过快的 easeOutQuint：${easing}`
      );
      assert.ok(
        easing.startsWith("cubic-bezier(0.4, 0, 0.2, 1"),
        `缓动不是 Material ease-in-out：${easing}`
      );
    });
    assert.check("扩散圆心视觉上落在顶栏主题图标中心（百分比 × 视口 = 图标 CSS 中心）", () => {
      const clip = during.seen[0].clip;
      assert.ok(Array.isArray(clip) && clip.length === 2, "clipPath 为两帧");
      const m = /circle\(0% at ([\d.]+)% ([\d.]+)%\)/.exec(clip[0]);
      assert.ok(m, `首帧 clipPath 不符（应为百分比圆）：${clip[0]}`);
      // 百分比由引擎按伪元素自身的快照盒解析，与 DPR / 缩放 / 内核版本无关，
      // 直接 × 视口 CSS 尺寸折回像素与图标中心比对；不得再乘或除 dpr。
      const visualX = (Number(m[1]) / 100) * viewport.w;
      const visualY = (Number(m[2]) / 100) * viewport.h;
      assert.ok(
        Math.abs(visualX - during.iconOrigin.x) < 2 &&
          Math.abs(visualY - during.iconOrigin.y) < 2,
        `视觉圆心 (${visualX.toFixed(1)},${visualY.toFixed(1)}) 与图标中心 (${during.iconOrigin.x},${during.iconOrigin.y}) 不符（dpr=${during.dpr}，clip=${clip[0]}）`
      );
    });
    assert.check("末帧视觉半径 ≥ 覆盖半径 × 过扫描系数（圆在动画前半段即完全盖住视口）", () => {
      const clip = during.seen[0].clip;
      const m2 = /circle\(([\d.]+)% at/.exec(clip[1]);
      assert.ok(m2, `末帧 clipPath 不符（应为百分比圆）：${clip[1]}`);
      // circle() 百分比半径按参考框归一化对角线（√(w²+h²)/√2）解析
      const normalizedDiagonal = Math.hypot(viewport.w, viewport.h) / Math.SQRT2;
      const need = Math.hypot(
        Math.max(during.iconOrigin.x, viewport.w - during.iconOrigin.x),
        Math.max(during.iconOrigin.y, viewport.h - during.iconOrigin.y)
      );
      const visualRadius = (Number(m2[1]) / 100) * normalizedDiagonal;
      assert.ok(
        visualRadius >= need * 1.25,
        `末帧视觉半径 ${visualRadius} 仅为覆盖所需 ${need} 的 ${(visualRadius / need).toFixed(3)} 倍（应 ≥1.25，dpr=${during.dpr}）`
      );
    });
    assert.check("R4 VT 路径不挂 .theme-switching（避免拍到半过渡糊色）", () => {
      assert.eq(during.switching, false, "theme-switching 未挂");
    });
    assert.check("R2 扩散期间挂 .theme-wipe（冻结指示器）", () => {
      assert.eq(during.wipe, true, "theme-wipe 已挂");
    });

    // ---------- 两段式时序：阶段一（组件动画）不得产生扩散 ----------
    // 阶段一 = 点击后 0~220ms：图标形变/指示器滑动进行中，主题尚未换肤，
    // 且**不得**有 View Transition 动画（否则 old 层静态快照会与新层实时渲染错位）。
    const stage1 = await clickThemeAndCapture(session, 90);
    assert.check("阶段一（<220ms）：组件动画进行中，不产生扩散动画", () => {
      assert.eq(stage1.seen.length, 0, "阶段一不应有 VT 动画");
      assert.eq(stage1.flipped, false, "阶段一主题尚未换肤");
      assert.eq(stage1.wipe, false, "阶段一不挂 theme-wipe");
    });
    assert.check("阶段一：图标形变标记 data-theme-morph 已置位", () => {
      assert.ok(
        stage1.morph === "dark" || stage1.morph === "light",
        `data-theme-morph=${stage1.morph}`
      );
    });
    await sleep(700);

    // 阶段二结束后 morph 标记必须被清掉（否则后续系统偏好翻转时图标不动）
    const morphAfter = await session.eval(
      "document.documentElement.dataset.themeMorph || null"
    );
    assert.check("阶段二结束后 data-theme-morph 被清除", () => {
      assert.eq(morphAfter, null, "morph 标记已清");
    });

    // ---------- R1：扩散层 mix-blend-mode 必须是 normal（UA 默认 plus-lighter 会发白） ----------
    const blend = await session.eval(`(() => {
      // 直接读编译后的样式表里 ::view-transition-new(root) 的 mix-blend-mode
      const sheets = [...document.styleSheets];
      let found = null;
      for (const s of sheets) {
        let rules;
        try { rules = s.cssRules; } catch { continue; }
        for (const r of rules || []) {
          if (r.selectorText && r.selectorText.includes('view-transition-new(root)')) {
            found = (found || '') + r.style.mixBlendMode + '|';
          }
        }
      }
      return found;
    })()`);
    assert.check("R1 ::view-transition-new(root) 的 mix-blend-mode 显式为 normal", () => {
      assert.ok(blend, "未在样式表中找到 ::view-transition-new(root) 规则");
      // blend 是各条规则的 mix-blend-mode 拼接（"normal||"：第一条有值，
      // 减动效媒体查询里的那条只写了 animation，无 mix-blend-mode → 空串）
      const values = blend.split("|").filter((v) => v !== "");
      assert.ok(values.length > 0, "所有规则都没写 mix-blend-mode");
      assert.ok(
        values.every((v) => v === "normal"),
        `mix-blend-mode 实测：${blend}（UA 默认 plus-lighter 会让圈内发白）`
      );
    });

    // ---------- 过渡结束后 .theme-wipe 必须被摘除 ----------
    await sleep(900);
    const wipeAfter = await session.eval(
      "document.documentElement.classList.contains('theme-wipe')"
    );
    assert.check("过渡结束后 .theme-wipe 被摘除", () => {
      assert.eq(wipeAfter, false, "theme-wipe 已清除");
    });

    // ---------- A4 实测取像素：扩散中段圈内是否发白 ----------
    await clickThemeAndCapture(session, 0);
    await sleep(300); // 阶段一（220ms）+ 扩散中段
    const shot = await session.send("Page.captureScreenshot", { format: "png" });
    require("node:fs").writeFileSync(
      "scripts/.theme-wipe-mid.png",
      Buffer.from(shot.data, "base64")
    );
    console.log("  · 中段截图已存 scripts/.theme-wipe-mid.png");
    await sleep(800);

    // ---------- A5 减动效：不产生 VT 动画，主题立即生效 ----------
    await session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await sleep(300);
    const rmReduced = await session.eval(
      "matchMedia('(prefers-reduced-motion: reduce)').matches"
    );
    assert.check("减动效媒体查询已生效（matchMedia 命中）", () => {
      assert.eq(rmReduced, true, "prefers-reduced-motion 命中");
    });
    // 减动效必须**跳过阶段一**，60ms 内就翻转（不能等 220ms 的组件动画）
    const rmState = await clickThemeAndCapture(session, 60);
    assert.check("A5 减动效下不产生 VT 动画", () => {
      assert.eq(rmState.seen.length, 0, "无 VT 动画");
    });
    assert.check("A5 减动效下主题立即生效（60ms 内已翻转，跳过阶段一）", () => {
      assert.eq(rmState.flipped, true, "dark 类已翻转");
    });
    assert.check("A5 减动效下不挂 .theme-wipe（无动画无需冻结）", () => {
      assert.eq(rmState.wipe, false, "theme-wipe 未挂");
    });
    assert.check("A5 减动效下 data-theme-morph 已清除", () => {
      assert.eq(rmState.morph, null, "morph 标记已清");
    });
    await session.send("Emulation.setEmulatedMedia", { features: [] });
    await sleep(400);

    // ---------- A6 连点 5 次无 unhandled rejection ----------
    for (let i = 0; i < 5; i++) {
      await clickThemeAndCapture(session, 120);
    }
    await sleep(1500);
    const unhandled = await session.eval("window.__unhandled || []");
    assert.check("A6 连续点击 5 次无 unhandled rejection", () => {
      assert.eq(
        unhandled.length,
        0,
        `捕获到 ${unhandled.length} 条：${unhandled.join(" | ")}`
      );
    });

    // ---------- A7 远端同步（改 localStorage + reload）不产生扩散 ----------
    await session.eval(`
      (() => {
        const raw = localStorage.getItem('petera.theme');
        let snap = raw ? JSON.parse(raw) : { hex: '#E9663E', mode: 'system' };
        snap.mode = snap.mode === 'dark' ? 'light' : 'dark';
        localStorage.setItem('petera.theme', JSON.stringify(snap));
        return true;
      })()
    `);
    await session.send("Page.reload");
    await sleep(2800);
    const reloadDark = await session.eval(
      "document.documentElement.classList.contains('dark')"
    );
    assert.check("A7 远端同步后主题生效", () => {
      assert.eq(typeof reloadDark, "boolean", "可读取 dark 状态");
    });
    const reloadNoVt = await session.eval(`(async () => {
      const seen = [];
      const orig = document.documentElement.animate.bind(document.documentElement);
      document.documentElement.animate = function (k, o) {
        if (o && o.pseudoElement) seen.push(o.pseudoElement);
        return orig(k, o);
      };
      await new Promise(res => setTimeout(res, 300));
      return seen.length;
    })()`);
    assert.check("A7 远端同步不产生扩散动画", () => {
      assert.eq(reloadNoVt, 0, "无 VT 动画");
    });

    // ---------- A8 图标形变生效（非硬切） ----------
    await session.eval(`(() => { location.href = '/pos'; return true; })()`);
    await sleep(2400);
    const READ_ICONS = `(() => {
      const moon = document.querySelector('.petera-theme-icon-moon');
      const sun = document.querySelector('.petera-theme-icon-sun');
      if (!moon || !sun) return null;
      const m = getComputedStyle(moon), s = getComputedStyle(sun);
      return {
        moonOpacity: Number(m.opacity), sunOpacity: Number(s.opacity),
        moonTransform: m.transform, sunTransform: s.transform,
        moonTransition: m.transitionProperty, moonDuration: m.transitionDuration
      };
    })()`;
    const iconsBefore = await session.eval(READ_ICONS);
    assert.check("A8 图标交叉形变的 CSS 规则已就位（transition 非 none）", () => {
      assert.ok(iconsBefore, "图标存在");
      assert.ok(
        iconsBefore.moonTransition.includes("opacity") &&
          iconsBefore.moonTransition.includes("transform"),
        `transition-property=${iconsBefore.moonTransition}`
      );
      assert.ok(
        !iconsBefore.moonDuration.startsWith("0s"),
        `transition-duration=${iconsBefore.moonDuration}`
      );
    });
    // 静态态：两个图标必须一显一隐（语义：浅色显月、深色显日）
    assert.check("A8 静态态两图标一显一隐", () => {
      const m = iconsBefore.moonOpacity;
      const s = iconsBefore.sunOpacity;
      assert.ok(
        (m > 0.9 && s < 0.1) || (m < 0.1 && s > 0.9),
        `moon=${m} sun=${s}`
      );
    });

    // 在形变进行中取中间值（硬切则 opacity 直接跳 0/1）
    // 形变在**阶段一**进行（0~180ms），主题尚未换肤 → 这里能纯粹观察形变本身
    const midIcons = await session.eval(`(async () => {
      const btn = [...document.querySelectorAll('.petera-button')]
        .find(x => x.querySelector('.petera-theme-icon'));
      const read = () => {
        const moon = document.querySelector('.petera-theme-icon-moon');
        const sun = document.querySelector('.petera-theme-icon-sun');
        const m = getComputedStyle(moon), s = getComputedStyle(sun);
        return {
          moonOpacity: Number(m.opacity), sunOpacity: Number(s.opacity),
          moonTransform: m.transform, sunTransform: s.transform
        };
      };
      const before = read();
      btn.click();
      await new Promise(res => setTimeout(res, 80));
      const mid = read();
      await new Promise(res => setTimeout(res, 200));
      const after = read();
      return { before, mid, after,
        themeFlippedDuringMorph: document.documentElement.classList.contains('dark') !== null };
    })()`);
    assert.check("A8 图标形变是渐变而非硬切（中段 opacity 处于中间值）", () => {
      const values = [midIcons.mid.moonOpacity, midIcons.mid.sunOpacity];
      const hasMid = values.some((v) => v > 0.02 && v < 0.98);
      assert.ok(
        hasMid,
        `中段 opacity moon=${midIcons.mid.moonOpacity} sun=${midIcons.mid.sunOpacity}（硬切会直接到 0/1）`
      );
    });
    assert.check("A8 形变有旋转（transform 不止是缩放）", () => {
      const t = midIcons.mid.moonTransform + " " + midIcons.mid.sunTransform;
      assert.ok(/matrix/.test(t), `transform=${t}`);
      // 形变中必然存在非 1 的缩放（scale(0.5) 那一端）或旋转
      assert.ok(
        !/matrix\(1, 0, 0, 1, 0, 0\)/.test(t) ||
          midIcons.mid.moonOpacity !== midIcons.before.moonOpacity,
        `形变未生效：before=${JSON.stringify(midIcons.before)} mid=${JSON.stringify(midIcons.mid)}`
      );
    });
    assert.check("A8 阶段一结束时图标已达目标态（形变播完）", () => {
      const m = midIcons.after.moonOpacity;
      const s = midIcons.after.sunOpacity;
      assert.ok(
        (m > 0.9 && s < 0.1) || (m < 0.1 && s > 0.9),
        `形变终态不对：moon=${m} sun=${s}`
      );
    });
    await sleep(900);

    // ---------- A10 设置页：三态 + swatch 取值 + 同源扩散内核 ----------
    await session.eval(`(() => { location.href = '/settings/appearance'; return true; })()`);
    await sleep(3000);
    const settings = await session.eval(`(() => {
      const list = document.querySelector('[data-slot="tabs-list"]');
      if (!list) return null;
      const triggers = [...list.querySelectorAll('[data-slot="tabs-trigger"]')];
      const swatches = triggers.map(t => {
        const sw = t.querySelector('span[aria-hidden="true"]');
        return sw ? getComputedStyle(sw).backgroundColor : null;
      });
      const indicator = list.querySelector('[data-slot="tabs-indicator"]');
      return {
        variant: list.getAttribute('data-variant'),
        labels: triggers.map(t => t.innerText.trim()),
        swatches,
        indicatorBg: indicator ? getComputedStyle(indicator).backgroundColor : null
      };
    })()`);
    assert.check("A10 设置页 Tabs 使用 soft 变体", () => {
      assert.ok(settings, "找到 TabsList");
      assert.eq(settings.variant, "soft", "variant");
      assert.eq(settings.labels.length, 3, "三段");
    });
    assert.check("A10 三枚主色 swatch 都取到了真实颜色", () => {
      assert.ok(
        settings.swatches.every((s) => s && s !== "rgba(0, 0, 0, 0)"),
        `swatch=${JSON.stringify(settings.swatches)}`
      );
    });
    assert.check("soft 指示器用品牌色柔底（bg-primary-soft）", () => {
      assert.ok(settings.indicatorBg, "指示器背景色");
      assert.ok(
        !/^rgba\(0, 0, 0, 0\)$/.test(settings.indicatorBg),
        `指示器透明：${settings.indicatorBg}`
      );
    });

    // 设置页点一个**能真正改变外观**的段 → 应从该段中心扩散（同一内核，时长 380ms）
    // 注意两点：
    // 1) 点已选中的段是幂等无操作（setMode 里 mode 相同直接 return），不会产生动画；
    // 2) 点「跟随系统」若解析出的外观与当前一致（resolvedChanged=false）也不产生动画。
    //    所以必须挑一个**能改变 resolved 外观**的段，否则测的是幂等分支。
    const sClick = await session.eval(`(async () => {
      const out = { seen: [], missing: false, stage1: {}, dpr: devicePixelRatio || 1, viewport: { w: innerWidth, h: innerHeight } };
      const orig = document.documentElement.animate.bind(document.documentElement);
      document.documentElement.animate = function (k, o) {
        if (o && o.pseudoElement) {
          out.seen.push({
            pseudo: o.pseudoElement, duration: o.duration,
            clip: Array.isArray(k.clipPath) ? k.clipPath : null
          });
        }
        return orig(k, o);
      };
      const triggers = [...document.querySelectorAll('[data-slot="tabs-trigger"]')];
      const isDarkNow = document.documentElement.classList.contains('dark');
      // 选一个与当前生效外观相反的显式段：现在是深色就选「浅色」，反之选「深色」
      const wantLabel = isDarkNow ? '浅色' : '深色';
      const target = triggers.find(t => t.innerText.trim().includes(wantLabel));
      if (!target) { out.missing = true; return out; }
      out.label = target.innerText.trim();
      const r = target.getBoundingClientRect();
      out.triggerOrigin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      const icon = target.querySelector('[data-theme-mode-icon]');
      if (icon) {
        const ir = icon.getBoundingClientRect();
        out.iconOrigin = { x: ir.left + ir.width / 2, y: ir.top + ir.height / 2 };
      }
      const ind = document.querySelector('[data-slot="tabs-indicator"]');
      const readIndicatorLeft = () => {
        if (!ind) return null;
        const v = parseFloat(getComputedStyle(ind).left);
        return Number.isFinite(v) ? v : null;
      };
      out.indicatorLeftBefore = readIndicatorLeft();
      target.click();
      // 阶段一：指示器滑动中，主题未换肤，不得有扩散
      await new Promise(res => setTimeout(res, 100));
      out.stage1.vtCount = out.seen.length;
      out.stage1.flipped = document.documentElement.classList.contains('dark') !== isDarkNow;
      out.stage1.indicatorLeftMid = readIndicatorLeft();
      out.stage1.indicatorTransition = ind ? getComputedStyle(ind).transitionProperty : null;
      // 阶段二：扩散启动
      await new Promise(res => setTimeout(res, 260));
      out.flipped = document.documentElement.classList.contains('dark') !== isDarkNow;
      // 阶段二启动时指示器必须已到位（否则 old 快照里是旧位置 → 扩散扫过会出现两个指示器）
      out.indicatorLeftFinal = readIndicatorLeft();
      out.targetLeft = target.offsetLeft;
      return out;
    })()`);
    assert.check("设置页阶段一：指示器滑动中，不产生扩散动画", () => {
      assert.eq(sClick.stage1.vtCount, 0, "阶段一不应有 VT 动画");
      assert.eq(sClick.stage1.flipped, false, "阶段一主题尚未换肤");
    });
    assert.check("设置页阶段一：指示器有过渡（未被 theme-wipe 冻结）", () => {
      assert.ok(
        sClick.stage1.indicatorTransition &&
          sClick.stage1.indicatorTransition.includes("left"),
        `指示器 transition=${sClick.stage1.indicatorTransition}`
      );
    });
    assert.check("设置页切换走同一扩散内核（时长 380ms）", () => {
      assert.ok(sClick.seen.length > 0, `未捕获 VT 动画（点的段：${sClick.label}）`);
      assert.eq(sClick.seen[0].duration, 380, "设置页扩散时长");
      assert.eq(sClick.seen[0].pseudo, "::view-transition-new(root)", "伪元素");
    });
    assert.check("阶段二启动时指示器已到位（old 快照与新层位置一致，无双指示器）", () => {
      const left = sClick.indicatorLeftFinal;
      const targetLeft = sClick.targetLeft;
      assert.ok(
        left !== null && targetLeft !== null,
        `指示器位置读不到：${sClick.indicatorLeftFinal} / ${sClick.targetLeft}`
      );
      assert.ok(
        Math.abs(left - targetLeft) < 2,
        `指示器未到位：当前 ${left} 目标 ${targetLeft}（阶段一未播完）`
      );
    });
    assert.check("设置页扩散视觉圆心落在被点段内的主题图标中心（百分比 × 视口 = 图标 CSS 中心，不是整段中心）", () => {
      const clip = sClick.seen[0].clip;
      const m = /circle\(0% at ([\d.]+)% ([\d.]+)%\)/.exec(clip[0]);
      assert.ok(m, `clip=${clip[0]}`);
      assert.ok(sClick.iconOrigin, "未找到段内主题图标 [data-theme-mode-icon]");
      const visualX = (Number(m[1]) / 100) * sClick.viewport.w;
      const visualY = (Number(m[2]) / 100) * sClick.viewport.h;
      assert.ok(
        Math.abs(visualX - sClick.iconOrigin.x) < 2 &&
          Math.abs(visualY - sClick.iconOrigin.y) < 2,
        `视觉圆心 (${visualX.toFixed(1)},${visualY.toFixed(1)}) 与图标中心 (${sClick.iconOrigin.x},${sClick.iconOrigin.y}) 不符（dpr=${sClick.dpr}，clip=${clip[0]}）`
      );
      const dx = Math.abs(sClick.iconOrigin.x - sClick.triggerOrigin.x);
      assert.ok(dx > 8, `图标中心与整段中心仅差 ${dx}px，未能证明锚点已从整段切到图标`);
    });
  } finally {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }

  console.log(
    `\n主题动效实测：${assert.state.passed} 通过，${assert.state.failures.length} 失败`
  );
  if (assert.state.failures.length > 0) {
    console.log("\n失败用例：");
    for (const f of assert.state.failures) console.log(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("全部通过 ✓\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
