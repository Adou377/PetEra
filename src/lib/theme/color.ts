// 动态主题色的色彩数学与派生规则（OKLCH → sRGB HEX）。
//
// 全局约定（theme-implementation-spec.md §0）：
// 1. 对外只产出 8bit #RRGGBB，不依赖浏览器对越界 oklch() 的色域映射；
// 2. 默认主题（hue 37.4 / chroma 0.173）走常量表短路，避免求解器 ±1/255 抖动；
// 3. 语义色、中性色不参与派生（由 globals.css 固定给出）。
//
// 本文件是纯函数模块：不触碰 DOM / window，可被 node 脚本直接跑断言。

/** 存储里的明暗偏好（三态） */
export type ThemeMode = "light" | "dark" | "system";

/** 屏幕上真正生效的明暗 */
export type ResolvedMode = "light" | "dark";

/** 会被派生注入的 9 个 CSS 变量（顺序无关，作为映射表的唯一来源） */
export const THEME_CSS_VAR_KEYS = [
  "--primary",
  "--primary-hover",
  "--primary-soft",
  "--primary-ink",
  "--primary-foreground",
  "--ring",
  "--chart-1",
  "--sidebar-primary",
  "--sidebar-ring",
] as const;

export type ThemeCssVarKey = (typeof THEME_CSS_VAR_KEYS)[number];

/** 一套（浅色或深色）派生 token，键就是 CSS 变量名 —— 内联脚本可直接遍历写回 */
export type ThemeTokenSet = Record<ThemeCssVarKey, string>;

export type ThemeTokens = { light: ThemeTokenSet; dark: ThemeTokenSet };

export const DEFAULT_HUE = 37.4;
export const DEFAULT_CHROMA = 0.173;
export const MIN_CHROMA = 0.1;
export const MAX_CHROMA = 0.2;

/** 浅色 primary 的白字对比度目标 */
const LIGHT_PRIMARY_MIN_CONTRAST = 3.25;
/** 浅色 primary-foreground 取白的最低门槛 */
const FOREGROUND_WHITE_MIN_CONTRAST = 3.0;

/** 默认主题常量表（与 globals.css :root / .dark 的声明逐字节一致） */
export const DEFAULT_THEME_TOKENS: ThemeTokens = {
  light: {
    "--primary": "#E9663E",
    "--primary-hover": "#D45229",
    "--primary-soft": "#FFEDE7",
    "--primary-ink": "#A73A16",
    "--primary-foreground": "#FFFFFF",
    "--ring": "#E9663E",
    "--chart-1": "#E9663E",
    "--sidebar-primary": "#E9663E",
    "--sidebar-ring": "#E9663E",
  },
  dark: {
    "--primary": "#FF8A62",
    "--primary-hover": "#FFA886",
    "--primary-soft": "#3D2821",
    "--primary-ink": "#FF9C7C",
    "--primary-foreground": "#2A130D",
    "--ring": "#FF8A62",
    "--chart-1": "#FF8A62",
    "--sidebar-primary": "#FF8A62",
    "--sidebar-ring": "#FF8A62",
  },
};

export type ThemePreset = {
  id: string;
  label: string;
  hue: number;
  chroma: number;
};

/** 预设色板（H / C 终值，见 theme-implementation-spec.md §3.2.4） */
export const THEME_PRESETS: ThemePreset[] = [
  { id: "coral", label: "珊瑚橙", hue: DEFAULT_HUE, chroma: DEFAULT_CHROMA },
  { id: "ocean", label: "海蓝", hue: 257.4, chroma: 0.2 },
  { id: "forest", label: "墨绿", hue: 160, chroma: 0.14 },
  { id: "violet", label: "紫罗兰", hue: 290, chroma: 0.15 },
  { id: "gold", label: "暖金", hue: 75, chroma: 0.15 },
];

/** 预设命中容差：环形色相差 ≤ 0.5°，色度差 ≤ 0.0005（见 theme-entry-ux.md §3.4 A2） */
export const PRESET_HUE_TOLERANCE = 0.5;
export const PRESET_CHROMA_TOLERANCE = 0.0005;

/** 色相归一到 [0, 360) */
export function normalizeHue(hue: number): number {
  if (!Number.isFinite(hue)) return DEFAULT_HUE;
  const wrapped = hue % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** 色相钳制到 [0, 360]（输入框用：360 是合法端点） */
export function clampHue(hue: number): number {
  if (!Number.isFinite(hue)) return DEFAULT_HUE;
  return Math.min(360, Math.max(0, hue));
}

/** 色度钳制到 [0.10, 0.20] */
export function clampChroma(chroma: number): number {
  if (!Number.isFinite(chroma)) return DEFAULT_CHROMA;
  return Math.min(MAX_CHROMA, Math.max(MIN_CHROMA, chroma));
}

/** 饱和度滑块百分比 → 色度（0 → 0.10，100 → 0.20） */
export function percentToChroma(percent: number): number {
  const v = Math.min(100, Math.max(0, Math.round(percent)));
  return clampChroma(MIN_CHROMA + v * 0.001);
}

/** 色度 → 饱和度滑块百分比（0.173 → 73） */
export function chromaToPercent(chroma: number): number {
  return Math.round((clampChroma(chroma) - MIN_CHROMA) * 1000);
}

/** 两个色相的环形最短距离 */
export function hueDistance(a: number, b: number): number {
  const diff = Math.abs(normalizeHue(a) - normalizeHue(b));
  return Math.min(diff, 360 - diff);
}

/** 当前 (hue, chroma) 命中的预设；未命中返回 null（合法状态：五块都不高亮） */
export function matchPreset(hue: number, chroma: number): ThemePreset | null {
  for (const preset of THEME_PRESETS) {
    if (
      hueDistance(hue, preset.hue) <= PRESET_HUE_TOLERANCE &&
      Math.abs(chroma - preset.chroma) <= PRESET_CHROMA_TOLERANCE
    ) {
      return preset;
    }
  }
  return null;
}

// ============ 色彩数学 ============

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function encodeGamma(v: number): number {
  const c = clamp01(v);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function toHex2(linear: number): string {
  return Math.round(encodeGamma(linear) * 255)
    .toString(16)
    .padStart(2, "0");
}

/**
 * OKLCH → sRGB HEX。
 * 按 OKLab 标准矩阵转换后做**通道钳制**（不采用 CSS Color 4 的 chroma-reduce）——
 * 深色 --primary 在两种做法下会差出两个色阶，全站统一钳制以保证首帧与运行时一致。
 */
export function oklchToHex(l: number, c: number, h: number): string {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  const r = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const bl = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;

  return `#${toHex2(r)}${toHex2(g)}${toHex2(bl)}`.toUpperCase();
}

/** 解析 #RRGGBB（不接受缩写，供内部对比度计算用） */
export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** WCAG 2.1 相对亮度 */
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 对比度（1 ~ 21） */
export function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * 求浅色 primary 的明度：在 [0.55, 0.68] 内二分最大 L，
 * 使白字对比度 ≥ 3.25:1（对比度随 L 单调递减）。
 */
export function solveLightPrimaryL(chroma: number, hue: number): number {
  let lo = 0.55;
  let hi = 0.68;
  for (let i = 0; i < 32; i += 1) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(oklchToHex(mid, chroma, hue), "#FFFFFF") >= LIGHT_PRIMARY_MIN_CONTRAST) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/** 浅/深两套派生 token */
export function deriveTokens(hue: number, chroma: number): ThemeTokens {
  const h = normalizeHue(hue);
  const c = clampChroma(chroma);

  // 默认主题短路：常量表钉死，避免"未操作却闪一下"
  if (Math.abs(h - DEFAULT_HUE) < 1e-6 && Math.abs(c - DEFAULT_CHROMA) < 1e-6) {
    return DEFAULT_THEME_TOKENS;
  }

  const inkForeground = oklchToHex(0.22, 0.04, h);

  const lightL = solveLightPrimaryL(c, h);
  const lightPrimary = oklchToHex(lightL, c, h);
  const light: ThemeTokenSet = {
    "--primary": lightPrimary,
    "--primary-hover": oklchToHex(lightL - 0.06, c, h),
    "--primary-soft": oklchToHex(0.96, c * 0.13, h),
    "--primary-ink": oklchToHex(0.5, c * 0.87, h),
    "--primary-foreground":
      contrastRatio("#FFFFFF", lightPrimary) >= FOREGROUND_WHITE_MIN_CONTRAST ? "#FFFFFF" : inkForeground,
    "--ring": lightPrimary,
    "--chart-1": lightPrimary,
    "--sidebar-primary": lightPrimary,
    "--sidebar-ring": lightPrimary,
  };

  const darkPrimary = oklchToHex(0.78, c, h);
  const dark: ThemeTokenSet = {
    "--primary": darkPrimary,
    "--primary-hover": oklchToHex(0.84, c * 0.82, h),
    "--primary-soft": oklchToHex(0.3, c * 0.2, h),
    "--primary-ink": oklchToHex(0.8, c * 0.8, h),
    "--primary-foreground": inkForeground,
    "--ring": darkPrimary,
    "--chart-1": darkPrimary,
    "--sidebar-primary": darkPrimary,
    "--sidebar-ring": darkPrimary,
  };

  return { light, dark };
}

/** 是否为默认主题（明暗偏好另算） */
export function isDefaultColor(hue: number, chroma: number): boolean {
  return (
    Math.abs(hue - DEFAULT_HUE) <= PRESET_HUE_TOLERANCE &&
    Math.abs(chroma - DEFAULT_CHROMA) <= PRESET_CHROMA_TOLERANCE
  );
}
