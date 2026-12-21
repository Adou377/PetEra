// 主题持久化：localStorage["petera.theme"] 的读写与校验。
//
// 快照结构：{ hue, chroma, mode, tokens: { light, dark } }
// - hue / chroma 是唯一事实来源（派生输入），tokens 是派生结果的两套快照；
// - tokens 只为首帧（JS 未就绪时）服务，运行时一律以 hue / chroma 重算为准；
// - 任何损坏/缺字段都静默回退默认，绝不抛错、不白屏。
import {
  DEFAULT_CHROMA,
  DEFAULT_HUE,
  THEME_CSS_VAR_KEYS,
  clampChroma,
  deriveTokens,
  normalizeHue,
  type ThemeMode,
  type ThemeTokenSet,
  type ThemeTokens,
} from "@/lib/theme/color";

export const THEME_STORAGE_KEY = "petera.theme";
export const THEME_CHANNEL_NAME = "petera:theme";

export type ThemeSnapshot = {
  hue: number;
  chroma: number;
  mode: ThemeMode;
  tokens: ThemeTokens;
};

const MODES: ThemeMode[] = ["light", "dark", "system"];

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === "string" && (MODES as string[]).includes(value);
}

/** 非法 mode 归一化为 system（不报错、不提示） */
export function normalizeMode(value: unknown): ThemeMode {
  return isThemeMode(value) ? value : "system";
}

function isHex(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

/** 校验一套 token；不合格返回 null（调用方会改用 hue/chroma 重算的那套） */
function parseTokenSet(value: unknown): ThemeTokenSet | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of THEME_CSS_VAR_KEYS) {
    if (!isHex(record[key])) return null;
  }
  const set = {} as ThemeTokenSet;
  for (const key of THEME_CSS_VAR_KEYS) set[key] = (record[key] as string).toUpperCase();
  return set;
}

export function parseThemeSnapshot(raw: string | null): ThemeSnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return coerceSnapshot(parsed);
}

/** 把任意来源（storage / BroadcastChannel）的对象收敛成合法快照 */
export function coerceSnapshot(value: unknown): ThemeSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;

  const hueRaw = record.hue;
  const chromaRaw = record.chroma;
  if (typeof hueRaw !== "number" || !Number.isFinite(hueRaw)) return null;
  if (typeof chromaRaw !== "number" || !Number.isFinite(chromaRaw)) return null;

  const hue = normalizeHue(hueRaw);
  const chroma = clampChroma(chromaRaw);
  const mode = normalizeMode(record.mode);

  const tokensRaw = record.tokens as Record<string, unknown> | undefined;
  const light = parseTokenSet(tokensRaw?.light);
  const dark = parseTokenSet(tokensRaw?.dark);
  // 快照与 hue/chroma 不一致时以重算为准（版本升级后自动收敛）
  const tokens = light && dark ? { light, dark } : deriveTokens(hue, chroma);

  return { hue, chroma, mode, tokens };
}

/** 读取快照；无存储 / 损坏 → null（静默回退默认） */
export function readThemeSnapshot(): ThemeSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    return parseThemeSnapshot(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** 写入快照；返回是否成功（配额满 / 隐私模式 / 被禁用 → false） */
export function writeThemeSnapshot(snapshot: ThemeSnapshot): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

/** 系统明暗偏好；读不到（无 matchMedia）返回 null，调用方按浅色兜底 */
export function systemPrefersDark(): boolean | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return null;
  }
}

/** 预设的默认值兜底（供初始化用，不含存储） */
export const DEFAULT_THEME_CONFIG = {
  hue: DEFAULT_HUE,
  chroma: DEFAULT_CHROMA,
  mode: "system" as ThemeMode,
};

