"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MemberLookupRow } from "@/components/layout/member-lookup-row";
import {
  loadMemberDirectoryByIds,
  searchMemberDirectory,
  type MemberLookupItem,
} from "@/lib/member-lookup";
import { MEMBER_LOOKUP_HINT } from "@/lib/contract/member-lookup";
import { stageLookupPreset } from "@/lib/member-lookup-preset";
import { guardNavigate } from "@/lib/navigation-guard";
import { createPendingOrder } from "@/app/(app)/pos/actions";
import { toPendingLines } from "@/lib/pos-pending-lines";
import { resolveLoadPendingAction } from "@/components/pos/load-pending-policy";
import { usePosCart, type PosMember } from "@/stores/pos-cart";

const RECENT_KEY = "petera.memberLookup.recent";
const RECENT_LIMIT = 5;
const DEBOUNCE_MS = 150;

const LOOKUP_ACTIONS = [
  { key: "bring_to_pos", label: "载入收银台", primary: true },
  { key: "view_profile", label: "查看档案", primary: false },
  { key: "boarding_checkin", label: "寄养入住", primary: false },
  { key: "new_appointment", label: "新建预约", primary: false },
] as const;

// 唤起前的焦点元素：模块级保存，避免把 ref 传进结果行回调触发 react-hooks/refs 误报
let focusToRestore: HTMLElement | null = null;

type ActionKey = "bring_to_pos" | "view_profile" | "boarding_checkin" | "new_appointment";

type MemberLookupContextValue = {
  open: () => void;
};

const MemberLookupContext = createContext<MemberLookupContextValue | null>(null);

export function useMemberLookup(): MemberLookupContextValue {
  const ctx = useContext(MemberLookupContext);
  if (!ctx) throw new Error("useMemberLookup 必须在 MemberLookupProvider 内使用");
  return ctx;
}

// 最近查档只存会员 id：余额 / 赠送金 / 权益 / 在住寄养数都是易变数据，
// 快照进 localStorage 会过期，展示与带入前必须回查主进程最新档案。
// 兼容旧版本把完整 MemberLookupItem[] 写进 recent 的历史数据。
function loadRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    const ids = parsed.map((item) =>
      typeof item === "string"
        ? item
        : item && typeof item === "object"
          ? (item as { id?: unknown }).id
          : null
    );
    return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(
      0,
      RECENT_LIMIT
    );
  } catch {
    return [];
  }
}

function saveRecentId(id: string): void {
  const next = [id, ...loadRecentIds().filter((x) => x !== id)].slice(0, RECENT_LIMIT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

function toPosMember(item: MemberLookupItem): PosMember {
  return {
    id: item.id,
    name: item.name,
    phone: item.phone,
    petNames: item.petNames,
    memberLevel: item.memberLevel,
    levelLabel: item.levelLabel,
    memberExpiresAt: item.memberExpiresAt,
    benefitStatus: item.benefitStatus,
    benefitReason: item.benefitReason,
    balance: item.balance,
    giftBalance: item.giftBalance,
    serviceDiscount: item.serviceDiscount,
    productDiscount: item.productDiscount,
    boardingDiscount: item.boardingDiscount,
  };
}

export function MemberLookupProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ q: string; data: MemberLookupItem[] } | null>(null);
  const [error, setError] = useState(false);
  const [active, setActive] = useState(0);
  const [activeAction, setActiveAction] = useState(0);
  const [recent, setRecent] = useState<MemberLookupItem[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [overwriteTarget, setOverwriteTarget] = useState<MemberLookupItem | null>(null);
  const seqRef = useRef(0);
  const recentSeqRef = useRef(0);

  const resetForMemberChange = usePosCart((s) => s.resetForMemberChange);
  const setPendingBringMember = usePosCart((s) => s.setPendingBringMember);

  // 打开面板时按 id 回查最近查档，保证余额等信息实时
  const refreshRecent = useCallback(() => {
    const ids = loadRecentIds();
    if (ids.length === 0) {
      recentSeqRef.current += 1;
      setRecent([]);
      setRecentLoading(false);
      return;
    }
    const seq = ++recentSeqRef.current;
    setRecentLoading(true);
    loadMemberDirectoryByIds(ids)
      .then((items) => {
        if (seq !== recentSeqRef.current) return;
        const byId = new Map(items.map((m) => [m.id, m]));
        setRecent(ids.map((id) => byId.get(id)).filter((m): m is MemberLookupItem => !!m));
      })
      .catch(() => {
        if (seq !== recentSeqRef.current) return;
        setRecent([]);
      })
      .finally(() => {
        if (seq === recentSeqRef.current) setRecentLoading(false);
      });
  }, []);

  const openLookup = useCallback(() => {
    focusToRestore = document.activeElement as HTMLElement | null;
    setQuery("");
    setResults(null);
    setError(false);
    setActive(0);
    setActiveAction(0);
    refreshRecent();
    setOpen(true);
  }, [refreshRecent]);

  const closeLookup = useCallback(() => {
    setOpen(false);
    // 等待弹窗关闭动画结束再还原焦点
    requestAnimationFrame(() => focusToRestore?.focus());
  }, []);

  // Ctrl+K / ⌘K 全局唤起
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) return;
        openLookup();
      } else if (e.key === "Escape" && open) {
        // 独立兜底：不依赖弹窗层 Esc 监听（某些输入法组合态下会被吞）
        e.preventDefault();
        closeLookup();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, openLookup, closeLookup]);

  const trimmed = query.trim();
  const current = results && results.q === trimmed ? results.data : null;

  // 防抖检索：仅接受最新请求
  useEffect(() => {
    if (!trimmed) {
      seqRef.current += 1;
      return;
    }
    const seq = ++seqRef.current;
    const timer = setTimeout(() => {
      searchMemberDirectory(trimmed)
        .then((data) => {
          if (seq !== seqRef.current) return;
          setResults({ q: trimmed, data });
          setError(false);
          setActive(0);
          setActiveAction(0);
        })
        .catch(() => {
          if (seq !== seqRef.current) return;
          setError(true);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);

  const items = useMemo(() => (trimmed ? current ?? [] : recent), [trimmed, current, recent]);

  const applyBringToPos = useCallback(
    (member: PosMember) => {
      // 静态导出下 usePathname 可能带尾斜杠（/pos/），必须用 startsWith 匹配，
      // 否则同页带入会误走跨页分支（同页 push 是 no-op，会员永远绑不上）
      if (pathname.startsWith("/pos")) {
        resetForMemberChange(member);
        toast.success(`已载入会员 ${member.name}`);
        return;
      }
      setPendingBringMember(member);
      guardNavigate("/pos", () => router.push("/pos"));
    },
    [pathname, resetForMemberChange, setPendingBringMember, router]
  );

  const runBringToPos = useCallback(
    (member: MemberLookupItem) => {
      const state = usePosCart.getState();
      const sameMember = state.member?.id === member.id;
      if (pathname.startsWith("/pos") && sameMember) return;

      const action = resolveLoadPendingAction({
        hasMember: !!state.member,
        itemCount: state.items.length + state.boardingDrafts.length,
        pendingLoaded: !!state.pendingOrderNo,
      });

      if (action === "HOLD_THEN_LOAD") {
        void createPendingOrder({
          memberId: state.member?.id ?? null,
          items: toPendingLines(state.items),
        }).then((r) => {
          if (!r.ok) {
            toast.error(`挂单失败：${r.error}`);
            return;
          }
          toast.success(`原清单已挂单 ${r.data.orderNo}`);
          applyBringToPos(toPosMember(member));
        });
        return;
      }
      if (action === "CONFIRM_OVERWRITE") {
        setOverwriteTarget(member);
        return;
      }
      applyBringToPos(toPosMember(member));
    },
    [pathname, applyBringToPos]
  );

  const runAction = useCallback(
    (member: MemberLookupItem, action: ActionKey) => {
      closeLookup();
      saveRecentId(member.id);
      const dispatch = (target: MemberLookupItem) => {
        if (action === "bring_to_pos") {
          runBringToPos(target);
        } else if (action === "view_profile") {
          guardNavigate(`/members?member=${target.id}`, (href) => router.push(href));
        } else if (action === "boarding_checkin") {
          stageLookupPreset("boarding_checkin", target);
          guardNavigate("/boarding", () => router.push("/boarding"));
        } else if (action === "new_appointment") {
          stageLookupPreset("new_appointment", target);
          guardNavigate("/appointments", () => router.push("/appointments"));
        }
      };
      // 动作执行前再回查一次最新档案，杜绝带入旧余额 / 旧权益
      void loadMemberDirectoryByIds([member.id])
        .then(([latest]) => dispatch(latest ?? member))
        .catch(() => dispatch(member));
    },
    [closeLookup, runBringToPos, router]
  );

  // 面板级键盘处理：挂在弹窗容器上而不是输入框——
  // 鼠标点过动作按钮后焦点不在输入框，Tab / Enter 仍需生效；
  // preventDefault 同时抑制按钮的 Enter 默认激活与 Tab 焦点移动
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeLookup();
      return;
    }
    if (items.length === 0) return;
    const safeActive = Math.min(active, items.length - 1);
    const actionCount = LOOKUP_ACTIONS.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % items.length);
      setActiveAction(0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + items.length) % items.length);
      setActiveAction(0);
    } else if (e.key === "Tab") {
      e.preventDefault();
      setActiveAction((i) => (i + (e.shiftKey ? -1 : 1) + actionCount) % actionCount);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const a = LOOKUP_ACTIONS[activeAction]?.key ?? "bring_to_pos";
      runAction(items[safeActive], a as ActionKey);
    }
  };

  return (
    <MemberLookupContext.Provider value={{ open: openLookup }}>
      {children}

      <Dialog open={open} onOpenChange={(v) => (v ? undefined : closeLookup())}>
        {open && (
        <DialogContent
          showCloseButton={false}
          // 高度按内容自然撑开、上限贴近视口：5 条最近查档在最小窗口下也能完整呈现，
          // 仅当结果超出视口才由列表区滚动（不再用 72vh / 55vh 双重硬上限截掉第 5 行）
          bodyClassName="gap-0 p-0 max-h-[92dvh] overflow-hidden"
          className="top-[4vh] max-h-[92dvh] -translate-y-0 overflow-hidden sm:max-w-[600px]"
        >
          <div onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b border-border/60 px-4">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              role="combobox"
              aria-expanded="true"
              aria-controls="member-lookup-listbox"
              aria-activedescendant={items.length > 0 ? `member-lookup-option-${active}` : undefined}
              aria-label={MEMBER_LOOKUP_HINT}
              autoFocus
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!e.target.value.trim()) {
                  setResults(null);
                  setError(false);
                }
              }}
              placeholder={MEMBER_LOOKUP_HINT}
              className="h-12 w-full bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
            />
            {query && (
              <Button variant="text" size="sm" iconOnly
                type="button"
                onClick={() => setQuery("")}
                aria-label="清空输入"
                className="rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
            <kbd className="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
              Esc
            </kbd>
          </div>

          <div
            id="member-lookup-listbox"
            role="listbox"
            aria-label="会员与宠物查档结果"
            className="min-h-0 flex-1 overflow-y-auto p-2"
          >
            {!trimmed ? (
              <>
                <div className="px-3 py-1.5 text-label text-muted-foreground">
                  {recentLoading
                    ? "读取最近查档…"
                    : recent.length > 0
                      ? "最近查档"
                      : "输入会员或宠物信息"}
                </div>
                {recentLoading ? (
                  <div className="px-3 py-8 text-center text-caption text-muted-foreground" aria-busy="true">
                    正在刷新余额与会员信息…
                  </div>
                ) : recent.length === 0 ? (
                  <div className="px-3 py-8 text-center text-caption text-muted-foreground">
                    {MEMBER_LOOKUP_HINT}，选中后直接发起业务动作
                    <br />
                    <span className="text-muted-foreground/70">
                      最近查档的会员会显示在这里，方便快速再次开单
                    </span>
                  </div>
                ) : (
                  recent.map((m, idx) => (
                    <div
                      key={m.id}
                      id={`member-lookup-option-${idx}`}
                      role="option"
                      aria-selected={idx === active}
                    >
                      <MemberLookupRow
                        member={m}
                        active={idx === active}
                        onMouseEnter={() => {
                          setActive(idx);
                          setActiveAction(0);
                        }}
                        actions={LOOKUP_ACTIONS.map((a) => ({
                          key: a.key,
                          label: a.label,
                          primary: a.primary,
                          onRun: () => runAction(m, a.key as ActionKey),
                        }))}
                        activeActionKey={idx === active ? LOOKUP_ACTIONS[activeAction]?.key : undefined}
                      />
                    </div>
                  ))
                )}
              </>
            ) : error ? (
              <div role="alert" className="px-3 py-10 text-center text-caption text-destructive">
                查询失败，请重试
                <div className="mt-2">
                  <Button variant="link" size="sm"
                    type="button"
                    onClick={() => guardNavigate("/members", (href) => router.push(href))}
                    className="underline underline-offset-2 h-auto"
                  >
                    前往会员中心
                  </Button>
                </div>
              </div>
            ) : !current ? (
              <div className="px-3 py-10 text-center text-caption text-muted-foreground" aria-busy="true">
                搜索中…
              </div>
            ) : items.length === 0 ? (
              <div className="px-3 py-10 text-center text-caption text-muted-foreground">
                未找到匹配的会员或宠物
                <br />
                <span className="text-muted-foreground/70">
                  请检查输入，或在会员中心新建档案
                </span>
                <div className="mt-2">
                  <Button variant="link" size="sm"
                    type="button"
                    onClick={() => guardNavigate("/members", (href) => router.push(href))}
                    className="text-foreground underline underline-offset-2 h-auto"
                  >
                    前往会员中心
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="px-3 py-1.5 text-label text-muted-foreground">
                  会员与宠物 · {items.length} 条匹配
                </div>
                {items.map((m, idx) => (
                  <div
                    key={m.id}
                    id={`member-lookup-option-${idx}`}
                    role="option"
                    aria-selected={idx === active}
                  >
                    <MemberLookupRow
                      member={m}
                      active={idx === active}
                      onMouseEnter={() => {
                        setActive(idx);
                        setActiveAction(0);
                      }}
                      actions={LOOKUP_ACTIONS.map((a) => ({
                        key: a.key,
                        label: a.label,
                        primary: a.primary,
                        onRun: () => runAction(m, a.key as ActionKey),
                      }))}
                      activeActionKey={idx === active ? LOOKUP_ACTIONS[activeAction]?.key : undefined}
                    />
                  </div>
                ))}
              </>
            )}
          </div>

          {items.length > 0 && (
            <div className="flex shrink-0 items-center gap-4 border-t border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
              <span>↑↓ 选会员</span>
              <span>Tab 切动作</span>
              <span>↵ 执行</span>
              <span>Esc 关闭</span>
            </div>
          )}
          </div>
        </DialogContent>
        )}
      </Dialog>

      <ConfirmDialog
        open={overwriteTarget !== null}
        onOpenChange={(v) => {
          if (!v) setOverwriteTarget(null);
        }}
        title="带入新会员并清空收银台？"
        description="带入后当前收银台清单与草稿将被清空，已载入的待结算单也会解除。"
        confirmLabel="清空并带入"
        tone="destructive"
        onConfirm={() => {
          const target = overwriteTarget;
          setOverwriteTarget(null);
          if (target) applyBringToPos(toPosMember(target));
        }}
      />
    </MemberLookupContext.Provider>
  );
}
