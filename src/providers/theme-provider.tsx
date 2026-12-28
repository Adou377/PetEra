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
// - 离散操作（点顶栏 / 点分段 / 点预设 / 恢复默认 / 色值输入提交）立即写；
// - 连续操作（拖取色器）250ms 防抖；
// - unmount / pagehide / visibilitychange→hidden / beforeunload 强制 flush。
import { useEffect, useSyncExternalStore } from "react";
import {
  DEFAULT_HEX,
  DEFAULT_THEME_TOKENS,
  THEME_CSS_VAR_KEYS,
  deriveTokens,
  isDefaultColor,
  normalizeHex,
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
import {
  prefersReducedMotion,
  runThemeWipe,
  THEME_WIPE_DURATION_MS,
  type ThemeWipeOrigin,
} from "@/lib/theme/view-transition";

export type ThemeStatus = "idle" | "updating" | "saved";

type ThemeState = {
  hex: string;
  mode: ThemeMode;
  /** 系统偏好；matchMedia 不可用时为 null（按浅色兜底） */
  systemPref: ResolvedMode | null;
  tokens: ThemeTokens;
  status: ThemeStatus;
  storageAvailable: boolean;
};

const DEFAULT_STATE: ThemeState = {
  hex: DEFAULT_HEX,
  mode: "system",
  systemPref: null,
  tokens: DEFAULT_THEME_TOKENS,
  status: "idle",
  storageAvailable: true,
};

/** 180ms 过渡挂载在 <html> 的短时类上（不是 body，否则只有背景在动） */
const SWITCH_CLASS = "theme-switching";
const SWITCH_REMOVE_MS = 220;
/** View Transitions 圆形扩散期间挂在 <html> 上的标记（冻结指示器等） */
const WIPE_CLASS = "theme-wipe";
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
/** View Transitions 扩散期间的标记清理定时器 */
let wipeTimer: ReturnType<typeof setTimeout> | null = null;
/** 阶段一 → 阶段二的等待定时器（组件动画播完才启动扩散） */
let wipeStartTimer: ReturnType<typeof setTimeout> | null = null;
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
  // 图标形变的临时标记在此清掉：形变目标态与此刻的 .dark 目标态一致，
  // 移除后由 .dark 规则接管，视觉上无跳变（清不掉就会残留、后续系统偏好翻转时图标不动）。
  delete root.dataset.themeMorph;
}

/** 只给「整页色彩」加 180ms 过渡：切明暗时用，拖取色器时不用（跟手优先） */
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

function commit(
  partial: Partial<ThemeState>,
  options: {
    transition?: boolean;
    /** 圆形扩散圆心；给了就走 View Transitions 路径 */
    origin?: ThemeWipeOrigin | null;
    /** 扩散时长（ms） */
    duration?: number;
    /** 阶段一：先播组件动画，等这么久再启动扩散（ms） */
    delay?: number;
  } = {},
) {
  const prevResolved = resolveModeOf(state);
  state = { ...state, ...partial };
  const resolvedChanged = resolveModeOf(state) !== prevResolved;
  if (partial.status === "updating" && savedTimer) {
    clearTimeout(savedTimer);
    savedTimer = null;
  }

  // VT 路径：不挂 .theme-switching —— 挂了会让新快照拍到半过渡的糊颜色（R4）。
  if (options.origin && resolvedChanged) {
    const snapshot = state;
    const root = document.documentElement;
    const duration = options.duration ?? THEME_WIPE_DURATION_MS;
    // 减动效偏好：跳过阶段一，等再久也没意义（用户要的就是瞬时切换）
    const delay = prefersReducedMotion() ? 0 : (options.delay ?? 0);

    // 阶段一：立刻通知 React（控件自己的动画随即开始 —— Tabs 指示器滑动）。
    // 此时 .dark 还没翻，主题外观不变；阶段二才真正换肤。
    emit();

    // 阶段一开始：解冻指示器（若上一轮扩散还在跑），让本轮的组件动画能正常滑动。
    // 阶段二启动时会重新挂上 —— 那时组件动画已播完，两层指示器位置一致，冻结无害。
    if (wipeTimer) {
      clearTimeout(wipeTimer);
      wipeTimer = null;
    }
    root.classList.remove(WIPE_CLASS);

    const startWipe = () => {
      // 先挂标记再开过渡：startViewTransition 会抓旧快照，冻结指示器必须在快照前生效。
      root.classList.add(WIPE_CLASS);
      const started = runThemeWipe({ origin: options.origin!, duration }, () => {
        applyToDom(snapshot);
        emit();
      });
      if (!started) {
        // 减动效 / 不支持 VT：runThemeWipe 已直接 mutate，不需要过渡期标记
        root.classList.remove(WIPE_CLASS);
        return;
      }
      // 动画结束后再摘标记：早摘会让 Tabs 指示器在扩散中途恢复滑动而撕裂（R2）。
      // 连点时先清掉上一个定时器，否则旧定时器会提前摘掉新一轮的标记。
      if (wipeTimer) clearTimeout(wipeTimer);
      wipeTimer = setTimeout(() => {
        wipeTimer = null;
        root.classList.remove(WIPE_CLASS);
      }, duration + 80);
    };

    if (delay > 0) {
      // 阶段一 → 阶段二的间隔。连点时取消上一轮的等待，避免两次扩散叠在一起。
      if (wipeStartTimer) clearTimeout(wipeStartTimer);
      wipeStartTimer = setTimeout(() => {
        wipeStartTimer = null;
        startWipe();
      }, delay);
    } else {
      startWipe();
    }
    return;
  }

  // 既有路径：180ms 交叉淡入（远端同步 / 系统偏好变化 / 减动效）
  if (options.transition && resolvedChanged) beginSwitching();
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
    channel.postMessage({ hex: state.hex, mode: state.mode });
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
    hex: state.hex,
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
  // 本地手指优先：正在拖取色器时丢弃远端，避免颜色被别的窗口拉回去
  if (Date.now() - lastLocalEditAt < LOCAL_PRIORITY_MS) return;
  const snapshot = coerceSnapshot(data);
  if (!snapshot) return;

  const before = resolveModeOf(state);
  const resolvedChanged = resolveModeOf({ ...state, mode: snapshot.mode }) !== before;
  // 远端已经落过盘：本窗口只应用，不写回、不再广播（防回声）
  commit(
    {
      hex: snapshot.hex,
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
        hex: stored.hex,
        mode: stored.mode,
        // 运行时一律以 hex 重算为准：快照里的 tokens 只为首帧服务，
        // 派生规则升级后快照自动收敛（下一次写盘就回写新的 tokens）
        tokens: deriveTokens(stored.hex),
        systemPref,
      }
    : { ...DEFAULT_STATE, systemPref };

  applyToDom(state);
  // 旧版 { hue, chroma } 快照已在 coerceSnapshot 中迁移到 hex，这里补写一次让落盘格式收敛
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !normalizeHex(parsed.hex)) {
      writeThemeSnapshot({ hex: state.hex, mode: state.mode, tokens: state.tokens });
    }
  } catch {
    /* 忽略：损坏快照已回退默认 */
  }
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

/** 连续操作：拖取色器 */
export function setHex(hex: string) {
  const next = normalizeHex(hex);
  if (!next || next === state.hex) return;
  commit({ hex: next, tokens: deriveTokens(next), status: "updating" });
  scheduleWrite();
}

/** 离散操作：HEX 输入提交 / 点预设色板（立即落盘，不产生中间态） */
export function setHexCommit(hex: string) {
  const next = normalizeHex(hex);
  if (!next || next === state.hex) return;
  commit({ hex: next, tokens: deriveTokens(next), status: "updating" });
  persistNow();
}

/**
 * 离散操作：明暗三态。点已选中的段是幂等无操作（不写盘、不广播）。
 *
 * origin 给了就走 View Transitions 圆形扩散（圆心取用户刚点的那个控件）。
 * 没给（远端同步 / 系统偏好变化 / 恢复默认）→ 维持 180ms 交叉淡入。
 *
 * delay 是**阶段一**时长：先让控件自己的动画（Tabs 指示器滑动 / 图标形变）播完，
 * 再启动扩散。VT 的 old 层是静态快照 —— 若两阶段并行，扩散扫过控件时会出现
 * "旧状态快照"与"新实时渲染"跳变（用户反馈的"卡顿"）。
 */
export function setMode(
  mode: ThemeMode,
  origin?: ThemeWipeOrigin | null,
  duration?: number,
  delay?: number,
) {
  if (mode === state.mode) return;
  const before = resolveModeOf(state);
  const changed = resolveModeOf({ ...state, mode }) !== before;
  commit(
    { mode, status: "updating" },
    { transition: changed, origin: origin ?? null, duration, delay },
  );
  persistNow();
}

/** 顶栏一键翻转：把「生效外观」取反写成显式值（主色一律不动） */
export function toggleMode(
  origin?: ThemeWipeOrigin | null,
  duration?: number,
  delay?: number,
) {
  setMode(
    resolveModeOf(state) === "dark" ? "light" : "dark",
    origin ?? null,
    duration,
    delay,
  );
}

/** 恢复默认：珊瑚橙 + 跟随系统 */
export function resetTheme() {
  const before = resolveModeOf(state);
  const tokens = deriveTokens(DEFAULT_HEX);
  const changed = resolveModeOf({ ...state, mode: "system" }) !== before;
  commit(
    { hex: DEFAULT_HEX, mode: "system", tokens, status: "updating" },
    { transition: changed }
  );
  persistNow();
}

// ============ React 接口 ============

export type ThemeApi = {
  hex: string;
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
  setHex: (hex: string) => void;
  setHexCommit: (hex: string) => void;
  /** 带 origin 时走 View Transitions 圆形扩散；不带则走 180ms 交叉淡入 */
  setMode: (
    mode: ThemeMode,
    origin?: ThemeWipeOrigin | null,
    duration?: number,
    delay?: number,
  ) => void;
  reset: () => void;
  toggleMode: (
    origin?: ThemeWipeOrigin | null,
    duration?: number,
    delay?: number,
  ) => void;
};

export function useTheme(): ThemeApi {
  const snapshot = useSyncExternalStore(subscribeTheme, getThemeState, getServerThemeState);
  return {
    hex: snapshot.hex,
    mode: snapshot.mode,
    resolvedMode: resolveModeOf(snapshot),
    systemPref: snapshot.systemPref,
    tokens: snapshot.tokens,
    status: snapshot.status,
    storageAvailable: snapshot.storageAvailable,
    isDefault: snapshot.mode === "system" && isDefaultColor(snapshot.hex),
    setHex,
    setHexCommit,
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
