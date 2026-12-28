// 动态主题色的色彩数学与派生规则（HEX → OKLCH → sRGB HEX）。
//
// 全局约定：
// 1. 用户配置的唯一规范值是浅色基准主色 `#RRGGBB`，用户输入的色值就是生效的浅色 --primary，
//    不再被明度求解器改写；深色侧与 hover / soft / ink / foreground 等由它自动派生；
// 2. 对外只产出 8bit #RRGGBB，不依赖浏览器对越界 oklch() 的色域映射；
// 3. 默认主题（#E9663E）走常量表短路，与 globals.css :root / .dark 逐字节一致；
// 4. 语义色、中性色不参与派生（由 globals.css 固定给出）。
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

/** 默认浅色基准色（与 globals.css :root --primary 逐字节一致） */
export const DEFAULT_HEX = "#E9663E";

/** 前景文字对比度门槛：浅色主色上白字不足时依次降为柔和深墨 / 纯黑 */
const FOREGROUND_MIN_CONTRAST = 4.5;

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
  hex: string;
};

/** 预设色板：hex 即浅色 --primary，深色侧由 deriveTokens 自动派生 */
export const THEME_PRESETS: ThemePreset[] = [
  { id: "coral", label: "珊瑚橙", hex: DEFAULT_HEX },
  { id: "ocean", label: "海蓝", hex: "#0E72EB" },
  { id: "forest", label: "墨绿", hex: "#008954" },
  { id: "violet", label: "紫罗兰", hex: "#7B67CC" },
  { id: "gold", label: "暖金", hex: "#AA6700" },
];

// ============ HEX 解析 ============

/** 规范化 #RGB / #RRGGBB / RRGGBB 为 #RRGGBB 大写；非法返回 null */
export function normalizeHex(input: string): string | null {
  if (typeof input !== "string") return null;
  let raw = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    raw = raw
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  if (!/^[0-9a-f]{6}$/i.test(raw)) return null;
  return `#${raw.toUpperCase()}`;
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

// ============ 色彩数学 ============

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function encodeGamma(v: number): number {
  const c = clamp01(v);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

function decodeGamma(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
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

/** sRGB HEX → OKLCH（与 oklchToHex 互逆，通道钳制后的色域外颜色会收敛到色域内） */
export function hexToOklch(hex: string): { l: number; c: number; h: number } | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => decodeGamma(v / 255));

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(a, bb);
  const H = C < 1e-6 ? 0 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
  return { l: L, c: C, h: H };
}

/** 浅/深两套派生 token：唯一规范输入是浅色基准色 HEX */
export function deriveTokens(hex: string): ThemeTokens {
  const primary = normalizeHex(hex);
  if (!primary) return DEFAULT_THEME_TOKENS;

  // 默认主题短路：常量表钉死，避免"未操作却闪一下"
  if (primary === DEFAULT_HEX) return DEFAULT_THEME_TOKENS;

  const { l, c, h } = hexToOklch(primary)!;
  const inkForeground = oklchToHex(0.22, Math.min(c, 0.04), h);
  const lightForeground =
    contrastRatio("#FFFFFF", primary) >= FOREGROUND_MIN_CONTRAST
      ? "#FFFFFF"
      : contrastRatio("#141414", primary) >= FOREGROUND_MIN_CONTRAST
        ? "#141414"
        : "#000000";

  const light: ThemeTokenSet = {
    "--primary": primary,
    "--primary-hover": oklchToHex(clamp01(l > 0.55 ? l - 0.06 : l + 0.06), c, h),
    "--primary-soft": oklchToHex(0.96, c * 0.13, h),
    "--primary-ink": oklchToHex(Math.min(0.5, Math.max(0.3, l - 0.12)), c * 0.87, h),
    "--primary-foreground": lightForeground,
    "--ring": primary,
    "--chart-1": primary,
    "--sidebar-primary": primary,
    "--sidebar-ring": primary,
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

/** 当前色值命中的预设；未命中返回 null（合法状态：五块都不高亮） */
export function matchPreset(hex: string): ThemePreset | null {
  const normalized = normalizeHex(hex);
  return THEME_PRESETS.find((preset) => preset.hex === normalized) ?? null;
}

/** 是否为默认主题色（明暗偏好另算） */
export function isDefaultColor(hex: string): boolean {
  return normalizeHex(hex) === DEFAULT_HEX;
}
