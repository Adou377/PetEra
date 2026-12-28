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

console.log("— 物理像素补偿（clip-path 在 ::view-transition-new(root) 上按物理像素解析） —");
check("dpr=1：圆心与半径不缩放", () => {
  const g = themeWipeGeometry({ x: 1322, y: 68 }, { width: 1502, height: 862 }, 1);
  close(g.cx, 1322, "cx");
  close(g.cy, 68, "cy");
  close(g.endRadiusDevicePx, g.coverRadiusCss * THEME_WIPE_OVERSCAN, "endRadius");
});
check("dpr=1.25：圆心按 dpr 放大，视觉 CSS 坐标回到图标", () => {
  const g = themeWipeGeometry({ x: 1322, y: 68 }, { width: 1502, height: 862 }, 1.25);
  close(g.cx / g.dpr, 1322, "cx / dpr");
  close(g.cy / g.dpr, 68, "cy / dpr");
  close(g.cx, 1652.5, "cx");
  close(g.cy, 85, "cy");
});
check("dpr=1.25：覆盖半径按 dpr 放大（否则圆只盖住 80% 视口 → 尾段残留旧主题）", () => {
  const g = themeWipeGeometry({ x: 1322, y: 68 }, { width: 1502, height: 862 }, 1.25);
  close(g.coverRadiusDevicePx, g.coverRadiusCss * 1.25, "coverRadiusDevicePx");
  close(
    g.endRadiusDevicePx / g.dpr,
    g.coverRadiusCss * THEME_WIPE_OVERSCAN,
    "endRadius 折算回 CSS"
  );
});
check("dpr 非法（0 / NaN）回退 1，不产生 NaN 坐标", () => {
  for (const bad of [0, -1, Number.NaN]) {
    const g = themeWipeGeometry({ x: 100, y: 50 }, { width: 1000, height: 800 }, bad);
    eq(g.dpr, 1, "dpr");
    ok(Number.isFinite(g.endRadiusDevicePx), "endRadius 有限");
    ok(!g.from.includes("NaN") && !g.to.includes("NaN"), "clip-path 不含 NaN");
  }
});
check("关键帧字符串以圆心为中心（起点半径 0，终点为放大后的过扫描半径）", () => {
  const g = themeWipeGeometry({ x: 500, y: 300 }, { width: 1500, height: 900 }, 1.5);
  eq(g.from, `circle(0px at ${g.cx}px ${g.cy}px)`, "from");
  eq(g.to, `circle(${g.endRadiusDevicePx}px at ${g.cx}px ${g.cy}px)`, "to");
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
