"use client";

// 主题运行时：模块级 store + useSyncExternalStore 订阅。
//
// 为什么不是 useState：
// - 主题是应用级单例（多个窗口通过 BroadcastChannel 共享），脱离 React 生命周期更自然；
// - 首帧已经由 <head> 内联脚本画好，provider 挂载后只需"接管"，不需要再触发一次渲染；
// - 用外部 store 可以避免在 effect 里同步 setState（react-hooks/set-state-in-effect），
//   也避免 SSR 初始化读到 localStorage 造成的 hydration 不一致。
//
// 落盘规则（theme-entry-ux.md §3.10）：
// - 离散操作（点顶栏 / 点分段 / 点预设 / 恢复默认 / 色相输入提交）立即写；
// - 连续操作（拖色相环 / 拖滑块 / 连按方向键）250ms 防抖；
// - unmount / pagehide / visibilitychange→hidden / beforeunload 强制 flush。
import { useEffect, useSyncExternalStore } from "react";
import {
  DEFAULT_CHROMA,
  DEFAULT_HUE,
  DEFAULT_THEME_TOKENS,
  THEME_CSS_VAR_KEYS,
  clampChroma,
  clampHue,
  deriveTokens,
  isDefaultColor,
  type ResolvedMode,
  type ThemeMode,
  type ThemeTokens,
} from "@/lib/theme/color";
import {
  THEME_CHANNEL_NAME,
  THEME_STORAGE_KEY,
  coerceSnapshot,
  parseThemeSnapshot,
  readThemeSnapshot,
  writeThemeSnapshot,
  type ThemeSnapshot,
} from "@/lib/theme/storage";

export type ThemeStatus = "idle" | "updating" | "saved";

type ThemeState = {
  hue: number;
  chroma: number;
  mode: ThemeMode;
  /** 系统偏好；matchMedia 不可用时为 null（按浅色兜底） */
  systemPref: ResolvedMode | null;
  tokens: ThemeTokens;
  status: ThemeStatus;
  storageAvailable: boolean;
};

const DEFAULT_STATE: ThemeState = {
  hue: DEFAULT_HUE,
  chroma: DEFAULT_CHROMA,
  mode: "system",
  systemPref: null,
  tokens: DEFAULT_THEME_TOKENS,
  status: "idle",
  storageAvailable: true,
};

/** 180ms 过渡挂载在 <html> 的短时类上（不是 body，否则只有背景在动） */
const SWITCH_CLASS = "theme-switching";
const SWITCH_REMOVE_MS = 220;
/** 连续操作的落盘防抖 */
const WRITE_DEBOUNCE_MS = 250;
/** 「刚生效」状态位保持时长 */
const SAVED_FLASH_MS = 1500;
/** 本地正在操作时丢弃远端广播的窗口 */
const LOCAL_PRIORITY_MS = 300;

let state: ThemeState = DEFAULT_STATE;
const listeners = new Set<() => void>();

let started = false;
let mediaQuery: MediaQueryList | null = null;
let channel: BroadcastChannel | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let savedTimer: ReturnType<typeof setTimeout> | null = null;
let switchTimer: ReturnType<typeof setTimeout> | null = null;
/** 最近一次本地改动时间（拖拽期间用于压住远端广播） */
let lastLocalEditAt = 0;

function emit() {
  listeners.forEach((listener) => listener());
}

function resolveModeOf(next: ThemeState): ResolvedMode {
  if (next.mode === "system") return next.systemPref ?? "light";
  return next.mode;
}

/** 把当前 resolved 那套 token 写进 <html>，并切换 .dark */
function applyToDom(next: ThemeState) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolved = resolveModeOf(next);
  root.classList.toggle("dark", resolved === "dark");
  const set = next.tokens[resolved];
  for (const key of THEME_CSS_VAR_KEYS) {
    root.style.setProperty(key, set[key]);
  }
}

/** 只给「整页色彩」加 180ms 过渡：切明暗时用，拖色相环/滑块时不用（跟手优先） */
function beginSwitching() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.add(SWITCH_CLASS);
  if (switchTimer) clearTimeout(switchTimer);
  switchTimer = setTimeout(() => {
    switchTimer = null;
    root.classList.remove(SWITCH_CLASS);
  }, SWITCH_REMOVE_MS);
}

function commit(partial: Partial<ThemeState>, options: { transition?: boolean } = {}) {
  state = { ...state, ...partial };
  if (partial.status === "updating" && savedTimer) {
    clearTimeout(savedTimer);
    savedTimer = null;
  }
  if (options.transition) beginSwitching();
  applyToDom(state);
  emit();
}

function armIdleTimer() {
  if (savedTimer) clearTimeout(savedTimer);
  savedTimer = setTimeout(() => {
    savedTimer = null;
    state = { ...state, status: "idle" };
    emit();
  }, SAVED_FLASH_MS);
}

/** 落盘完成 → 状态位进入「刚生效」，1.5s 后回常态 */
function markSaved() {
  state = { ...state, status: "saved" };
  armIdleTimer();
  emit();
}

function broadcast() {
  if (!channel) return;
  try {
    channel.postMessage({ hue: state.hue, chroma: state.chroma, mode: state.mode });
  } catch {
    /* 广播失败不影响本地 */
  }
}

/** 立即写入快照并广播（离散操作 / flush） */
function persistNow() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  lastLocalEditAt = Date.now();

  const snapshot: ThemeSnapshot = {
    hue: state.hue,
    chroma: state.chroma,
    mode: state.mode,
    tokens: state.tokens,
  };
  const ok = writeThemeSnapshot(snapshot);
  if (!ok && state.storageAvailable) {
    // 不可持久：不重试、不弹窗、不清空内存态，只打标记（外观页顶部出现提示条）
    state = { ...state, storageAvailable: false };
  }
  broadcast();
  markSaved();
}

function scheduleWrite() {
  lastLocalEditAt = Date.now();
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = null;
    persistNow();
  }, WRITE_DEBOUNCE_MS);
}

// ============ 远端（多窗口） ============

function receiveRemote(data: unknown) {
  // 本地手指优先：正在拖环/滑块时丢弃远端，避免颜色被别的窗口拉回去
  if (Date.now() - lastLocalEditAt < LOCAL_PRIORITY_MS) return;
  const snapshot = coerceSnapshot(data);
  if (!snapshot) return;

  const before = resolveModeOf(state);
  const nextState: ThemeState = {
    ...state,
    hue: snapshot.hue,
    chroma: snapshot.chroma,
    mode: snapshot.mode,
    tokens: snapshot.tokens,
  };
  const resolvedChanged = resolveModeOf(nextState) !== before;
  // 远端已经落过盘：本窗口只应用，不写回、不再广播（防回声）
  commit(
    {
      hue: snapshot.hue,
      chroma: snapshot.chroma,
      mode: snapshot.mode,
      tokens: snapshot.tokens,
      status: "updating",
    },
    { transition: resolvedChanged }
  );
  markSaved();
}

function handleSystemPrefChange(event: MediaQueryListEvent) {
  const nextPref: ResolvedMode = event.matches ? "dark" : "light";
  const before = resolveModeOf(state);
  const changed = state.mode === "system" && before !== nextPref;
  commit({ systemPref: nextPref }, { transition: changed });
}

function handleStorageEvent(event: StorageEvent) {
  if (event.key !== THEME_STORAGE_KEY || !event.newValue) return;
  const snapshot = parseThemeSnapshot(event.newValue);
  if (snapshot) receiveRemote(snapshot);
}

function handleVisibilityChange() {
  if (document.visibilityState === "hidden") flushThemeWrite();
}

/** 强制把未落盘的改动写下去（切子页 / 关窗 / 休眠前） */
export function flushThemeWrite() {
  if (writeTimer) persistNow();
}

// ============ 初始化 ============

function start() {
  if (started || typeof window === "undefined") return;
  started = true;

  if (typeof window.matchMedia === "function") {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  }
  const systemPref: ResolvedMode | null = mediaQuery ? (mediaQuery.matches ? "dark" : "light") : null;

  const stored = readThemeSnapshot();
  state = stored
    ? {
        ...DEFAULT_STATE,
        hue: stored.hue,
        chroma: stored.chroma,
        mode: stored.mode,
        // 运行时一律以 hue/chroma 重算为准：快照里的 tokens 只为首帧服务，
        // 派生规则升级后快照自动收敛（下一次写盘就回写新的 tokens）
        tokens: deriveTokens(stored.hue, stored.chroma),
        systemPref,
      }
    : { ...DEFAULT_STATE, systemPref };

  applyToDom(state);
  emit();

  mediaQuery?.addEventListener("change", handleSystemPrefChange);

  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(THEME_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent) => receiveRemote(event.data);
  }

  window.addEventListener("storage", handleStorageEvent);
  window.addEventListener("pagehide", flushThemeWrite);
  window.addEventListener("beforeunload", flushThemeWrite);
  document.addEventListener("visibilitychange", handleVisibilityChange);
}

function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
  };
}

function getThemeState() {
  return state;
}

function getServerThemeState() {
  return DEFAULT_STATE;
}

// ============ 动作 ============

/** 连续操作：拖色相环 / 方向键微调 */
export function setHue(hue: number) {
  const next = clampHue(hue);
  commit({ hue: next, tokens: deriveTokens(next, state.chroma), status: "updating" });
  scheduleWrite();
}

/** 连续操作：拖饱和度滑块 */
export function setChroma(chroma: number) {
  const next = clampChroma(chroma);
  commit({ chroma: next, tokens: deriveTokens(state.hue, next), status: "updating" });
  scheduleWrite();
}

/** 离散操作：色相数值输入提交 */
export function setHueCommit(hue: number) {
  const next = clampHue(hue);
  if (next === state.hue) return;
  commit({ hue: next, tokens: deriveTokens(next, state.chroma), status: "updating" });
  persistNow();
}

/** 离散操作：点预设色板（hue 与 chroma 同时变，不产生中间态） */
export function applyPreset(preset: { hue: number; chroma: number }) {
  const hue = clampHue(preset.hue);
  const chroma = clampChroma(preset.chroma);
  if (hue === state.hue && chroma === state.chroma) return;
  commit({ hue, chroma, tokens: deriveTokens(hue, chroma), status: "updating" });
  persistNow();
}

/** 离散操作：明暗三态。点已选中的段是幂等无操作（不写盘、不广播） */
export function setMode(mode: ThemeMode) {
  if (mode === state.mode) return;
  const before = resolveModeOf(state);
  const changed = resolveModeOf({ ...state, mode }) !== before;
  commit({ mode, status: "updating" }, { transition: changed });
  persistNow();
}

/** 顶栏一键翻转：把「生效外观」取反写成显式值（hue / chroma 一律不动） */
export function toggleMode() {
  setMode(resolveModeOf(state) === "dark" ? "light" : "dark");
}

/** 恢复默认：珊瑚橙 + 跟随系统 */
export function resetTheme() {
  const before = resolveModeOf(state);
  const tokens = deriveTokens(DEFAULT_HUE, DEFAULT_CHROMA);
  const changed = resolveModeOf({ ...state, mode: "system" }) !== before;
  commit(
    { hue: DEFAULT_HUE, chroma: DEFAULT_CHROMA, mode: "system", tokens, status: "updating" },
    { transition: changed }
  );
  persistNow();
}

// ============ React 接口 ============

export type ThemeApi = {
  hue: number;
  chroma: number;
  mode: ThemeMode;
  /** 生效外观：system 时取系统偏好（读不到按浅色） */
  resolvedMode: ResolvedMode;
  systemPref: ResolvedMode | null;
  /** 当前浅/深两套派生 token 快照（外观页需要读当前 primary 的 HEX 值） */
  tokens: ThemeTokens;
  status: ThemeStatus;
  storageAvailable: boolean;
  /** 是否已是默认外观（珊瑚橙 + 跟随系统） */
  isDefault: boolean;
  setHue: (hue: number) => void;
  setChroma: (chroma: number) => void;
  setHueCommit: (hue: number) => void;
  applyPreset: (preset: { hue: number; chroma: number }) => void;
  setMode: (mode: ThemeMode) => void;
  reset: () => void;
  toggleMode: () => void;
};

export function useTheme(): ThemeApi {
  const snapshot = useSyncExternalStore(subscribeTheme, getThemeState, getServerThemeState);
  return {
    hue: snapshot.hue,
    chroma: snapshot.chroma,
    mode: snapshot.mode,
    resolvedMode: resolveModeOf(snapshot),
    systemPref: snapshot.systemPref,
    tokens: snapshot.tokens,
    status: snapshot.status,
    storageAvailable: snapshot.storageAvailable,
    isDefault: snapshot.mode === "system" && isDefaultColor(snapshot.hue, snapshot.chroma),
    setHue,
    setChroma,
    setHueCommit,
    applyPreset,
    setMode,
    reset: resetTheme,
    toggleMode,
  };
}

/**
 * 根部 Provider：只负责在应用挂载时启动 store（读快照、监听系统偏好与多窗口），
 * 并在卸载时把未落盘的改动 flush 掉。主题值本身由 useTheme 直接订阅，避免 context 带来
 * 额外的 re-render 面。
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useSyncExternalStore(subscribeTheme, getThemeState, getServerThemeState);

  useEffect(() => {
    return () => {
      // 外观页 unmount 时写盘；应用整体卸载（关窗）同样兜底
      flushThemeWrite();
    };
  }, []);

  return <>{children}</>;
}
