/**
 * 明暗主题切换的动效内核：View Transitions 圆形扩散。
 *
 * 为什么用命令式 `document.startViewTransition` 而不是 React 19.3 的 `<ViewTransition>`：
 * 后者只在 **React 自己发起的提交**（startTransition / useDeferredValue / Suspense reveal）
 * 前后抓快照。而本项目的主题是**命令式 DOM 直写**（`applyToDom()` 同步写 <html> 的
 * `.dark` 类与 CSS 变量，React 完全不知情），快照边界永远抓不到主题切换。
 * 为迁就 `<ViewTransition>` 把主题改成 React state 驱动，会一次推翻三条既有设计：
 * 首帧防闪（内联脚本会与 React 抢 <html> 的 class）、单一实现原则、多窗口同步。
 *
 * 命令式 API 与 React 版本完全无关 —— 本模块零依赖、不 import React，
 * 在 React 19.2.8 上就能用。
 *
 * 详见 docs/plans/明暗主题切换动效方案.md。
 */

/** 扩散圆心（视口坐标） */
export type ThemeWipeOrigin = { x: number; y: number };

/** 扩散参数 */
export type ThemeWipeOptions = {
  origin: ThemeWipeOrigin;
  /** 时长（ms）。顶栏 420 / 设置页 380 */
  duration?: number;
  // 目标半径由内核按「覆盖视口半径 × THEME_WIPE_OVERSCAN」统一计算，调用方不传
};

/**
 * 扩散缓动：**前段刻意放缓**。
 *
 * 之前用的是 easeOutQuint `cubic-bezier(0.22, 1, 0.36, 1)` —— 时间进度才 20% 时
 * 半径就已到 76%，前 80ms 就铺满 3/4 屏幕 → 圆形感完全消失，观感是"瞬间完成"，
 * 圆心也失去了视觉锚点（用户反馈"扩散中心不是按钮"）。
 *
 * 换成 Material 标准 ease-in-out：时间进度 24%（100ms）时半径约 30%（462px），
 * 圆从按钮"长出来"的过程清晰可见。
 */
export const THEME_WIPE_EASING = "cubic-bezier(0.4, 0, 0.2, 1)";

/** 默认扩散时长（ms） */
export const THEME_WIPE_DURATION_MS = 420;

/**
 * 扩散半径过扫描系数：目标半径 = 覆盖视口所需半径 × 该系数。
 *
 * 为什么必须过扫描：
 * - 缓动曲线末端趋平，最后 ~10% 半径要吃掉约 1/4 时长；此时只剩视口最远角的一小块旧主题，
 *   而整屏快照的 clip-path 重绘在应用页面上有可见延迟（实测最后一帧仍落后约 100ms）。
 * - WAAPI 一到 duration 就结束，View Transition 随即拆除伪元素树（→ 直接露出新主题）：
 *   那一小块旧主题还没被圆扫到，就会"卡一下 → 剩余部分瞬间完成"。
 * - 把目标半径乘 1.25 后，圆在动画约一半时间（52%）就完全覆盖视口；后半段是在视口外继续扩张，
 *   即使绘制有延迟也看不出来，拆树时屏幕上早已全部是新主题。
 *
 * 1.25 对应 Material 缓动在时间进度 ~52% 走完 80% 路程，可容忍约 200ms 的末帧绘制延迟；
 * 再小覆盖会被拖进缓动末段，余量不足；更大则可见扩散时长被压得过短。
 */
export const THEME_WIPE_OVERSCAN = 1.25;

/**
 * 生成扩散关键帧的几何（clip-path 字符串 + 数值）。
 *
 * ⚠️ **不要用 px 写圆心/半径，必须用百分比。**
 *
 * Chromium 对 `::view-transition-new(root)` 上的 clip-path 像素长度，在某些合成路径 /
 * 版本（实测高 DPR 快照、Electron 与浏览器不一致）下会按物理像素解析，导致 CSS 像素
 * 坐标落点偏移（圆心变成坐标 ÷ dpr，半径同步缩水）。所以本模块曾乘过 dpr 补偿 ——
 * 但该行为随 Chromium 版本与「OS 缩放 / 页面缩放 / 软件渲染」而变：在修正后的内核上
 * 乘 dpr 反而把圆心推到 坐标 × dpr，浏览器里就出现"圆心偏离"。
 *
 * 百分比由引擎按伪元素自身的参考框（快照盒）解析：无论引擎内部用 CSS 像素还是设备像素，
 * 百分比都锚定同一个盒子的同一比例位置 → 圆心恒落在图标、半径恒按比例覆盖视口，
 * 与 DPR、缩放、内核版本均无关，因此不再需要（也不该做）任何 dpr 换算。
 *
 * 参考框尺寸用 `window.innerWidth/innerHeight`（实测含滚动条，与快照盒一致；
 * 用 `documentElement.clientWidth` 会因剔除滚动条而偏掉几个像素）。
 */
export function themeWipeGeometry(
  origin: ThemeWipeOrigin,
  viewport: { width: number; height: number }
) {
  const w = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 0;
  const h = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 0;
  const coverRadiusCss = wipeRadiusToCover(origin.x, origin.y, w, h);

  // circle() 百分比半径按参考框归一化对角线（√(w²+h²)/√2）解析
  const normalizedDiagonal = Math.hypot(w, h) / Math.SQRT2;
  const xPercent = w > 0 ? (origin.x / w) * 100 : 50;
  const yPercent = h > 0 ? (origin.y / h) * 100 : 50;
  const endRadiusPercent =
    normalizedDiagonal > 0
      ? ((coverRadiusCss * THEME_WIPE_OVERSCAN) / normalizedDiagonal) * 100
      : 0;

  const px = round4(xPercent);
  const py = round4(yPercent);
  const pr = round4(endRadiusPercent);

  return {
    xPercent: px,
    yPercent: py,
    endRadiusPercent: pr,
    coverRadiusCss,
    from: `circle(0% at ${px}% ${py}%)`,
    to: `circle(${pr}% at ${px}% ${py}%)`,
  };
}

/** 百分比保留 4 位小数：0.0001% × 视口约 0.002px，远低于可见精度 */
function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/**
 * 阶段一（组件动画）时长（ms）：主题扩散**之前**先让控件自己的动画播完。
 *
 * 为什么要分两段：
 * - View Transitions 的 old 层是**静态快照**、new 层是**实时渲染**。两阶段并行时，
 *   扩散扫过控件的那一瞬间，old 层显示的是旧字形/旧指示器位置，new 层是新状态 →
 *   视觉上跳一下（用户反馈的"卡顿"），圆心也因此失去锚点。
 * - 先让组件动画播完再启动 VT，old 快照拍到的就是**组件动画的终态**，
 *   两层一致 → 扩散扫过时不再跳变。
 *
 * 取 220ms：必须**大于**最长的组件动画（Tabs 指示器滑动 200ms），留 20ms 余量，
 * 否则阶段二启动时指示器还没到位，撕裂会重现。
 */
export const THEME_COMPONENT_ANIM_MS = 220;

/** 设置页的扩散时长（比顶栏略短：连续试三段时更跟手） */
export const THEME_WIPE_DURATION_SETTINGS_MS = 380;

/**
 * 纯函数：圆心到覆盖整个视口所需的半径。
 *
 * 圆心在视口内时，到最远角的距离即所需半径；圆心在视口外时取各轴向外距离的
 * 最大值取 hypot —— 保证半径恒 ≥ 到最远角的距离，扩散能覆盖全屏不留死角。
 */
export function wipeRadiusToCover(x: number, y: number, w: number, h: number): number {
  const dx = Math.max(x, w - x);
  const dy = Math.max(y, h - y);
  return Math.hypot(dx, dy);
}

/**
 * 能力探测：Electron 44 / Chromium 152 恒为 true，保留兜底以防将来换壳。
 */
export function supportsThemeViewTransition(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function"
  );
}

/**
 * 用户偏好「减少动效」→ 跳过 VT。
 *
 * 必须由 JS 侧判定：CSS 的 `@media (prefers-reduced-motion: reduce)` 匹配不到
 * `::view-transition-*` 伪元素上跑的 WAAPI 动画，交给 CSS 会让减动效用户仍然看到
 * 整屏扩散。
 */
export function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * 在一次视图过渡中执行主题 DOM 变更，并从 origin 做圆形扩散。
 *
 * - 不支持 VT / 用户偏好减动效 → 直接执行 mutate（由调用方决定是否走 .theme-switching 淡入）。
 * - 正常路径 → 旧层静止不动，新层用 clip-path circle 从 origin 扩散出去。
 *   UA 默认的交叉淡入被关掉（`globals.css` 里 `animation: none`），
 *   `mix-blend-mode` 必须显式置 normal：UA 默认的 plus-lighter 在 image-pair 的
 *   isolate 上下文里会把两层颜色相加 → 扩散圈内发白。
 *
 * @returns 是否真的走了 View Transitions 路径（false = 直接 mutate，无动画）。
 *   调用方据此决定要不要挂 .theme-wipe 之类的过渡期标记。
 */
export function runThemeWipe(options: ThemeWipeOptions, mutate: () => void): boolean {
  if (!supportsThemeViewTransition() || prefersReducedMotion()) {
    mutate();
    return false;
  }

  const { origin } = options;
  const duration = options.duration ?? THEME_WIPE_DURATION_MS;

  let transition: ViewTransition;
  try {
    transition = document.startViewTransition(mutate);
  } catch {
    // 极老内核或被策略禁用：直接改，不让主题切换失败
    mutate();
    return false;
  }

  // ready 被拒 = 过渡被跳过（例如连续点击打断），吞掉避免 unhandled rejection
  transition.ready
    .then(() => {
      // 百分比坐标/半径：与 DPR、缩放、内核版本无关（见 themeWipeGeometry 注释）；
      // 过扫描让圆在动画前半段就完全盖住视口，避免拆树时最远角还残留旧主题
      const geo = themeWipeGeometry(origin, {
        width: window.innerWidth,
        height: window.innerHeight,
      });
      const anim = document.documentElement.animate(
        {
          clipPath: [geo.from, geo.to],
        },
        {
          duration,
          easing: THEME_WIPE_EASING,
          pseudoElement: "::view-transition-new(root)",
        }
      );
      return anim.finished.catch(() => {});
    })
    .catch(() => {});

  return true;
}
