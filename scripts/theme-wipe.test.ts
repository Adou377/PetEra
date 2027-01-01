// 明暗主题切换 · View Transitions 圆形扩散内核单测（纯函数，tsx 直跑）。
//
// 跑法：npx tsx scripts/theme-wipe.test.ts
//
// 验证目标：
//   1) wipeRadiusToCover：圆心无论在视口内哪个位置（含边界、含视口外），半径恒 ≥ 到最远角的距离
//   2) 减动效判定分支（matchMedia mock）
//   3) 能力探测分支（startViewTransition 存在与否）
//
// 背景：扩散圆心取用户刚点的控件中心（顶栏按钮在右上角 / 设置页 Tabs 某段），
// 半径若算小了会留下没被洗到的死角。wipeRadiusToCover 是这条不变量的唯一守卫。

import {
  prefersReducedMotion,
  supportsThemeViewTransition,
  wipeRadiusToCover,
  THEME_COMPONENT_ANIM_MS,
  THEME_WIPE_DURATION_MS,
  THEME_WIPE_DURATION_SETTINGS_MS,
  THEME_WIPE_EASING,
  THEME_WIPE_OVERSCAN,
  themeWipeGeometry,
} from "@/lib/theme/view-transition";

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}

function eq<T>(actual: T, expected: T, label = ""): void {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
  }
}
function close(actual: number, expected: number, label = ""): void {
  if (Math.abs(actual - expected) > 1e-9) {
    throw new Error(`${label} 期望 ${expected}，实际 ${actual}`);
  }
}
function ok(cond: boolean, label: string): void {
  if (!cond) throw new Error(label);
}

const W = 1920;
const H = 1080;

/** 圆心到四个角的距离 */
function cornerDistances(x: number, y: number): number[] {
  return [
    Math.hypot(x, y),
    Math.hypot(W - x, y),
    Math.hypot(x, H - y),
    Math.hypot(W - x, H - y),
  ];
}

console.log("— 扩散半径 —");
check("圆心在视口中心 → 半径 = 半对角线", () => {
  close(wipeRadiusToCover(960, 540, W, H), Math.hypot(960, 540), "半径");
});
check("圆心在左上角 → 半径 = 到右下角距离", () => {
  close(wipeRadiusToCover(0, 0, W, H), Math.hypot(W, H), "半径");
});
check("圆心在右上角（顶栏按钮的真实位置）→ 半径 = 到左下角距离", () => {
  close(wipeRadiusToCover(W, 0, W, H), Math.hypot(W, H), "半径");
});
check("圆心在左下角 → 半径 = 到右上角距离", () => {
  close(wipeRadiusToCover(0, H, W, H), Math.hypot(W, H), "半径");
});
check("圆心在右下角 → 半径 = 到左上角距离", () => {
  close(wipeRadiusToCover(W, H, W, H), Math.hypot(W, H), "半径");
});
check("圆心在四边中点 → 半径覆盖对角", () => {
  const top = wipeRadiusToCover(W / 2, 0, W, H);
  ok(top >= Math.hypot(W / 2, H), `上边中点半径 ${top} 未覆盖对角`);
  const left = wipeRadiusToCover(0, H / 2, W, H);
  ok(left >= Math.hypot(W, H / 2), `左边中点半径 ${left} 未覆盖对角`);
});
check("圆心在视口内任意位置 → 半径恒 ≥ 到最远角距离", () => {
  const points: Array<[number, number]> = [
    [1, 1],
    [100, 900],
    [1900, 100],
    [123, 456],
    [960, 1080],
    [0, 540],
  ];
  for (const [x, y] of points) {
    const r = wipeRadiusToCover(x, y, W, H);
    const maxCorner = Math.max(...cornerDistances(x, y));
    ok(r >= maxCorner - 1e-9, `圆心(${x},${y}) 半径 ${r} < 最远角 ${maxCorner}`);
  }
});
check("圆心在视口外（负坐标）→ 半径仍覆盖全屏", () => {
  const r = wipeRadiusToCover(-100, -50, W, H);
  ok(r >= Math.hypot(W + 100, H + 50) - 1e-9, `半径 ${r} 未覆盖`);
});
check("圆心在视口外（远超右下）→ 半径仍覆盖全屏", () => {
  const r = wipeRadiusToCover(W + 500, H + 500, W, H);
  ok(r >= Math.hypot(500, 500) - 1e-9, `半径 ${r} 未覆盖`);
});
check("视口为 0×0 → 半径为 0，不出 NaN", () => {
  close(wipeRadiusToCover(0, 0, 0, 0), 0, "半径");
});
check("半径恒不为负、不为 NaN", () => {
  for (const [x, y] of [[0, 0], [W, H], [-999, 500], [12.5, 33.3]] as Array<[number, number]>) {
    const r = wipeRadiusToCover(x, y, W, H);
    ok(Number.isFinite(r), `半径非有限值：${r}`);
    ok(r >= 0, `半径为负：${r}`);
  }
});

console.log("— 能力探测 —");
check("无 document 时 supportsThemeViewTransition 返回 false", () => {
  const g = globalThis as Record<string, unknown>;
  const origDoc = g.document;
  delete g.document;
  try {
    eq(supportsThemeViewTransition(), false, "无 document");
  } finally {
    if (origDoc !== undefined) g.document = origDoc;
  }
});
check("document 存在但无 startViewTransition → false", () => {
  const g = globalThis as Record<string, unknown>;
  const origDoc = g.document;
  g.document = {};
  try {
    eq(supportsThemeViewTransition(), false, "无 startViewTransition");
  } finally {
    if (origDoc !== undefined) g.document = origDoc;
    else delete g.document;
  }
});
check("document.startViewTransition 存在 → true", () => {
  const g = globalThis as Record<string, unknown>;
  const origDoc = g.document;
  g.document = { startViewTransition: () => ({}) };
  try {
    eq(supportsThemeViewTransition(), true, "有 startViewTransition");
  } finally {
    if (origDoc !== undefined) g.document = origDoc;
    else delete g.document;
  }
});

console.log("— 百分比关键帧（坐标系无关：不乘 dpr） —");

/** 从 clip-path 字符串里解析圆心/半径百分比 */
function parseClip(clip: string): { r: number; x: number; y: number } {
  const m = /circle\(([\d.]+)% at ([\d.]+)% ([\d.]+)%\)/.exec(clip);
  if (!m) throw new Error(`clip-path 不是百分比圆：${clip}`);
  return { r: Number(m[1]), x: Number(m[2]), y: Number(m[3]) };
}

check("圆心百分比换算回 CSS 像素 = 图标中心（无 dpr 乘法，任何 DPR 下都成立）", () => {
  const vp = { width: 1502, height: 862 };
  const g = themeWipeGeometry({ x: 1322, y: 68 }, vp);
  const c = parseClip(g.from);
  close(c.r, 0, "起点半径");
  ok(Math.abs((c.x / 100) * vp.width - 1322) < 0.01, "圆心 x 误差 <0.01px");
  ok(Math.abs((c.y / 100) * vp.height - 68) < 0.01, "圆心 y 误差 <0.01px");
});

check("末帧半径百分比换算回 CSS 像素 = 覆盖半径 × 过扫描系数", () => {
  const vp = { width: 1502, height: 862 };
  const g = themeWipeGeometry({ x: 1322, y: 68 }, vp);
  const c = parseClip(g.to);
  const normalizedDiagonal = Math.hypot(vp.width, vp.height) / Math.SQRT2;
  const radiusCss = (c.r / 100) * normalizedDiagonal;
  const expected = g.coverRadiusCss * THEME_WIPE_OVERSCAN;
  ok(Math.abs(radiusCss - expected) < 0.01, `末帧半径 ${radiusCss} 与期望 ${expected} 相差超过 0.01px`);
  ok(radiusCss >= g.coverRadiusCss * 1.25 - 1e-6, "末帧半径 ≥ 覆盖半径 ×1.25");
});

check("同比例缩放视口与圆心 → 百分比完全相同（对 DPR / 缩放 / 内核坐标系不敏感）", () => {
  const g1 = themeWipeGeometry({ x: 1322, y: 68 }, { width: 1502, height: 862 });
  const g2 = themeWipeGeometry({ x: 2644, y: 136 }, { width: 3004, height: 1724 });
  eq(g2.from, g1.from, "from");
  eq(g2.to, g1.to, "to");
});

check("百分比位数不下溢（4 位小数，视口内误差 <0.01px）", () => {
  const vp = { width: 1920, height: 1080 };
  const o = { x: 123.456, y: 78.9 };
  const g = themeWipeGeometry(o, vp);
  const c = parseClip(g.from);
  ok(Math.abs((c.x / 100) * vp.width - o.x) < 0.01, "x 误差 <0.01px");
  ok(Math.abs((c.y / 100) * vp.height - o.y) < 0.01, "y 误差 <0.01px");
});

check("视口为 0×0 → 不产生 NaN，百分比回退到中心", () => {
  const g = themeWipeGeometry({ x: 100, y: 50 }, { width: 0, height: 0 });
  ok(Number.isFinite(g.xPercent) && Number.isFinite(g.yPercent), "圆心百分比有限");
  ok(Number.isFinite(g.endRadiusPercent), "半径百分比有限");
  ok(!g.from.includes("NaN") && !g.to.includes("NaN"), "clip-path 不含 NaN");
  eq(g.from, "circle(0% at 50% 50%)", "兜底 from");
});

check("关键帧字符串格式：百分比圆、起点半径 0、圆心一致", () => {
  const g = themeWipeGeometry({ x: 500, y: 300 }, { width: 1500, height: 900 });
  const from = parseClip(g.from);
  const to = parseClip(g.to);
  eq(from.r, 0, "from 半径");
  eq(from.x, to.x, "圆心 x 一致");
  eq(from.y, to.y, "圆心 y 一致");
  ok(g.to.includes(`at ${g.xPercent}% ${g.yPercent}%`), `to=${g.to}`);
});

console.log("— 减动效判定 —");
check("matchMedia 不存在 → 不判为减动效", () => {
  const g = globalThis as Record<string, unknown>;
  const orig = g.matchMedia;
  delete g.matchMedia;
  try {
    eq(prefersReducedMotion(), false, "无 matchMedia");
  } finally {
    if (orig !== undefined) g.matchMedia = orig;
  }
});
check("prefers-reduced-motion: reduce 命中 → true", () => {
  const g = globalThis as Record<string, unknown>;
  const orig = g.matchMedia;
  g.matchMedia = (q: string) => ({
    matches: q.includes("prefers-reduced-motion") && q.includes("reduce"),
  });
  try {
    eq(prefersReducedMotion(), true, "reduce 命中");
  } finally {
    if (orig !== undefined) g.matchMedia = orig;
    else delete g.matchMedia;
  }
});
check("prefers-reduced-motion 未命中 → false", () => {
  const g = globalThis as Record<string, unknown>;
  const orig = g.matchMedia;
  g.matchMedia = () => ({ matches: false });
  try {
    eq(prefersReducedMotion(), false, "未命中");
  } finally {
    if (orig !== undefined) g.matchMedia = orig;
    else delete g.matchMedia;
  }
});

console.log("— 常量 —");
check("缓动为 Material ease-in-out（前段放缓，能看清圆形生长）", () => {
  eq(THEME_WIPE_EASING, "cubic-bezier(0.4, 0, 0.2, 1)", "缓动");
});
check("阶段一时长必须大于 Tabs 指示器滑动时长（200ms），否则指示器未到位就扩散", () => {
  ok(
    THEME_COMPONENT_ANIM_MS > 200,
    `阶段一 ${THEME_COMPONENT_ANIM_MS}ms 未超过指示器滑动 200ms`
  );
});
check("设置页扩散时长短于顶栏（连续试三段时更跟手）", () => {
  ok(
    THEME_WIPE_DURATION_SETTINGS_MS < THEME_WIPE_DURATION_MS,
    `设置页 ${THEME_WIPE_DURATION_SETTINGS_MS} 未短于顶栏 ${THEME_WIPE_DURATION_MS}`
  );
});
check("过扫描系数 ≥1.25：圆必须在动画前半段就覆盖视口（避免拆树时末角残留旧主题）", () => {
  ok(
    THEME_WIPE_OVERSCAN >= 1.25,
    `THEME_WIPE_OVERSCAN=${THEME_WIPE_OVERSCAN} 过小：覆盖会被拖到缓动末段，绘制延迟下仍会尾跳`
  );
});
check("过扫描系数 ≤1.5：不能为了尾巴安全把可见扩散压得过短", () => {
  ok(
    THEME_WIPE_OVERSCAN <= 1.5,
    `THEME_WIPE_OVERSCAN=${THEME_WIPE_OVERSCAN} 过大：可见扫过时间被过度压缩`
  );
});
check("扩散时长与阶段一时长之和在可接受区间（400~800ms）", () => {
  const total = THEME_COMPONENT_ANIM_MS + THEME_WIPE_DURATION_MS;
  ok(total >= 400 && total <= 800, `总时长 ${total}ms 超出可接受区间`);
});

console.log(`\n主题扩散内核单测：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  console.log("\n失败用例：");
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log("全部通过 ✓\n");
