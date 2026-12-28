// 主题持久化：localStorage["petera.theme"] 的读写与校验。
//
// 快照结构：{ hex, mode, tokens: { light, dark } }
// - hex 是唯一事实来源（浅色基准主色，用户输入的 #RRGGBB），tokens 是派生结果的两套快照；
// - tokens 只为首帧（JS 未就绪时）服务，运行时一律以 hex 重算为准；
// - 旧版 { hue, chroma, mode, tokens } 快照从 tokens.light["--primary"] 无损迁移到 hex；
// - 任何损坏/缺字段都静默回退默认，绝不抛错、不白屏。
import {
  DEFAULT_HEX,
  deriveTokens,
  normalizeHex,
  type ThemeMode,
  type ThemeTokens,
} from "@/lib/theme/color";

export const THEME_STORAGE_KEY = "petera.theme";
export const THEME_CHANNEL_NAME = "petera:theme";

export type ThemeSnapshot = {
  hex: string;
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

  const tokensRaw = record.tokens as Record<string, unknown> | undefined;
  const lightRaw = tokensRaw?.light as Record<string, unknown> | undefined;
  const legacyHex = normalizeHex(lightRaw?.["--primary"] as string);
  // 新快照读 hex；旧快照（hue/chroma）从效果等价的 tokens.light["--primary"] 迁移
  const hex = normalizeHex(record.hex as string) ?? legacyHex ?? DEFAULT_HEX;
  const mode = normalizeMode(record.mode);

  return { hex, mode, tokens: deriveTokens(hex) };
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
  hex: DEFAULT_HEX,
  mode: "system" as ThemeMode,
};
