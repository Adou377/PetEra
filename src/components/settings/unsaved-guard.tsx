"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { setActiveNavigationGuard } from "@/lib/navigation-guard";
import { setActiveCloseGuard } from "@/lib/window-close-guard";

/** 保存函数返回 true 表示已完成保存，可继续导航 */
type SaveHandler = () => Promise<boolean> | boolean;

/** push=站内跳转（链接/程序化）；back=浏览器后退；close=关闭应用 */
type LeaveIntent = { kind: "push"; href: string } | { kind: "back" } | { kind: "close" };

type UnsavedGuardContextValue = {
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  registerSave: (handler: SaveHandler | null) => void;
  navigate: (href: string) => void;
};

const UnsavedGuardContext = createContext<UnsavedGuardContextValue | null>(null);

function normalizePath(path: string): string {
  return path.replace(/\/+$/, "") || "/";
}

/**
 * 历史守卫标记。压入一条与当前页同 URL 的历史项，
 * 用户按后退时只会弹到这条守卫项上，URL 不变，Next 不会提前切换路由，
 * 从而把"后退"也接入同一套确认。
 */
const GUARD_STATE_KEY = "__peteraUnsavedGuard";

function pushGuardEntry(url: string) {
  const base = (window.history.state ?? {}) as Record<string, unknown>;
  window.history.pushState({ ...base, __NA: true, [GUARD_STATE_KEY]: true }, "", url);
}

export function UnsavedGuardProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const saveRef = useRef<SaveHandler | null>(null);
  const [pending, setPending] = useState<LeaveIntent | null>(null);
  const [saving, setSaving] = useState(false);
  const guardArmedRef = useRef(false);
  const guardUrlRef = useRef("");
  const leavingRef = useRef(false);
  // 用户已在应用内确认关闭：放行 beforeunload，避免 Chromium 原生系统弹窗
  const closeApprovedRef = useRef(false);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const setDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirtyState(next);
  }, []);

  const registerSave = useCallback((handler: SaveHandler | null) => {
    saveRef.current = handler;
  }, []);

  const requestPush = useCallback((href: string) => {
    if (normalizePath(href) === normalizePath(pathnameRef.current)) return;
    setPending({ kind: "push", href });
  }, []);

  const navigate = useCallback(
    (href: string) => {
      if (normalizePath(href) === normalizePath(pathname)) return;
      if (!dirtyRef.current) {
        router.push(href);
        return;
      }
      setPending({ kind: "push", href });
    },
    [pathname, router]
  );

  // 注册给程序化 router.push 使用（搜索面板等），避免绕过离开确认
  useEffect(() => {
    setActiveNavigationGuard({
      isDirty: () => dirtyRef.current,
      request: requestPush,
    });
    return () => setActiveNavigationGuard(null);
  }, [requestPush]);

  // 注册关闭守卫：主进程询问能否关闭时，由本页弹应用内确认框（而非系统弹窗）
  useEffect(() => {
    setActiveCloseGuard({
      isDirty: () => dirtyRef.current,
      request: () => setPending({ kind: "close" }),
    });
    return () => setActiveCloseGuard(null);
  }, []);

  // 关闭窗口/刷新时同样拦截，避免表单内容静默丢失
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      // 已在应用内确认关闭：放行，不再触发原生 beforeunload 弹窗
      if (closeApprovedRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  // 有未保存修改时拦截站内链接（侧栏、顶栏等），统一走"保存并离开/放弃"确认
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor || anchor.target === "_blank") return;
      const href = anchor.getAttribute("href");
      if (!href || !href.startsWith("/") || href.startsWith("//")) return;
      if (normalizePath(href.split(/[?#]/)[0] ?? href) === normalizePath(pathname)) return;
      event.preventDefault();
      event.stopPropagation();
      setPending({ kind: "push", href });
    };
    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
  }, [dirty, pathname]);

  // 变脏时压入一条守卫历史项，让浏览器后退先落在同 URL 的占位项上
  useEffect(() => {
    if (!dirty || guardArmedRef.current) return;
    leavingRef.current = false;
    guardUrlRef.current = window.location.href;
    pushGuardEntry(guardUrlRef.current);
    guardArmedRef.current = true;
  }, [dirty]);

  // 拦截后退：守卫项被弹出且仍停留在设置页 URL，说明用户按了后退
  useEffect(() => {
    const handler = () => {
      if (!dirtyRef.current) return;
      const currentPath = normalizePath(window.location.pathname);
      const guardPath = normalizePath(new URL(guardUrlRef.current, window.location.origin).pathname);
      if (currentPath !== guardPath) return;
      guardArmedRef.current = false;
      setPending({ kind: "back" });
    };
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);

  // 保存/撤销后不再有脏数据：回收占位的守卫项，避免"后退无反应"
  useEffect(() => {
    if (dirty || !guardArmedRef.current || leavingRef.current) return;
    guardArmedRef.current = false;
    window.history.back();
  }, [dirty]);

  // 取消离开且刚刚消费过守卫项（后退场景）时重新布防，保持后续回退仍被拦截
  const cancelLeave = useCallback(() => {
    const wasBack = pending?.kind === "back";
    setPending(null);
    if (!wasBack || !dirtyRef.current || guardArmedRef.current) return;
    guardUrlRef.current = window.location.href;
    pushGuardEntry(guardUrlRef.current);
    guardArmedRef.current = true;
  }, [pending]);

  const proceedPush = useCallback(
    (href: string) => {
      leavingRef.current = true;
      setDirty(false);
      setPending(null);
      if (!guardArmedRef.current) {
        router.push(href);
        return;
      }
      // 先回退消费守卫项，再跳转，避免在历史里留下一层重复的设置页
      guardArmedRef.current = false;
      const onPop = () => {
        window.removeEventListener("popstate", onPop);
        router.push(href);
      };
      window.addEventListener("popstate", onPop);
      window.history.back();
    },
    [router, setDirty]
  );

  const proceedBack = useCallback(() => {
    leavingRef.current = true;
    setDirty(false);
    setPending(null);
    // 后退场景下守卫项已被消费，再退一次才是用户真正想去的上一页
    guardArmedRef.current = false;
    window.history.back();
  }, [setDirty]);

  // 关闭应用：应用内确认后放行主进程真正关闭窗口
  const proceedClose = useCallback(() => {
    setDirty(false);
    setPending(null);
    closeApprovedRef.current = true;
    const win = typeof window !== "undefined" ? window.desktop?.win : undefined;
    void win?.confirmClose();
  }, [setDirty]);

  const handleSaveAndLeave = useCallback(async () => {
    if (!pending) return;
    setSaving(true);
    try {
      const handler = saveRef.current;
      const saved = handler ? await handler() : false;
      if (!saved) return;
      if (pending.kind === "back") proceedBack();
      else if (pending.kind === "close") proceedClose();
      else proceedPush(pending.href);
    } catch {
      // 保存函数内部已提示错误，这里保留弹窗与脏状态，便于用户重试
    } finally {
      setSaving(false);
    }
  }, [pending, proceedBack, proceedClose, proceedPush]);

  return (
    <UnsavedGuardContext.Provider value={{ dirty, setDirty, registerSave, navigate }}>
      {children}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !saving) cancelLeave();
        }}
        title="有未保存的修改"
        description={
          pending?.kind === "back"
            ? "返回上一页将丢失尚未保存的修改。"
            : pending?.kind === "close"
              ? "关闭应用将丢失尚未保存的修改。"
              : "离开当前设置页将丢失尚未保存的修改。"
        }
        confirmLabel={pending?.kind === "close" ? "放弃修改并关闭" : "放弃修改"}
        cancelLabel="继续编辑"
        tone="destructive"
        pending={saving}
        onConfirm={() => {
          if (!pending) return;
          if (pending.kind === "back") proceedBack();
          else if (pending.kind === "close") proceedClose();
          else proceedPush(pending.href);
        }}
        secondaryAction={{
          label: pending?.kind === "close" ? "保存并关闭" : "保存并离开",
          onClick: handleSaveAndLeave,
          pending: saving,
        }}
      />
    </UnsavedGuardContext.Provider>
  );
}

function useUnsavedGuardContext(): UnsavedGuardContextValue {
  const value = useContext(UnsavedGuardContext);
  if (!value) {
    throw new Error("未保存保护必须在 UnsavedGuardProvider 内使用");
  }
  return value;
}

/** 表单页声明"当前是否有未保存修改"，并注册保存函数供"保存并离开"使用 */
export function useUnsavedGuard(options: {
  isDirty: boolean;
  onSave?: SaveHandler;
}): void {
  const { isDirty, onSave } = options;
  const context = useUnsavedGuardContext();
  const saveRef = useRef<SaveHandler | undefined>(onSave);

  useEffect(() => {
    saveRef.current = onSave;
  }, [onSave]);

  // 依赖稳定的方法引用，避免 Provider 因 pending/saving 重渲染时误清脏状态
  const { registerSave, setDirty } = context;

  useEffect(() => {
    registerSave(() => saveRef.current?.() ?? false);
    return () => registerSave(null);
  }, [registerSave]);

  useEffect(() => {
    setDirty(isDirty);
  }, [setDirty, isDirty]);

  useEffect(() => {
    return () => setDirty(false);
  }, [setDirty]);
}

/** 子页导航使用：有未保存修改时先询问，否则直接跳转 */
export function useUnsavedNavigation(): (href: string) => void {
  return useUnsavedGuardContext().navigate;
}
