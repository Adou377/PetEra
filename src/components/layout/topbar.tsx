"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Plus, LogOut, Bell, X, ChevronDown } from "lucide-react";
import { Popover } from "@base-ui/react/popover";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/providers/auth-provider";
import { cn } from "@/lib/utils";
import { resolveAvatarSrc } from "@/lib/avatar";
import { isDesktopEnv } from "@/lib/ipc/client";
import { setPostSignOutPath } from "@/providers/auth-provider";
import { toast } from "sonner";
import { useMemberLookup } from "@/providers/member-lookup-provider";
import { MEMBER_LOOKUP_HINT } from "@/lib/contract/member-lookup";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { ClientDownloadIconButton } from "@/components/download/client-download-entry";
import { NewMemberDialog } from "@/components/members/new-member-dialog";
import { listReminders } from "@/app/(app)/reminders/actions";

export function Topbar() {
  const router = useRouter();
  const { user, signOut, mode, storeId, stores, switchStore, cloudSignOut } = useAuth();
  const { open: openLookup } = useMemberLookup();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [newMemberOpen, setNewMemberOpen] = useState(false);
  const [pendingStoreId, setPendingStoreId] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);

  const name = user?.name || "老板";
  const avatarSrc = resolveAvatarSrc(user?.image);
  const isMac =
    typeof window !== "undefined" && window.desktop?.platform === "darwin";

  // Popover 关闭与 Dialog 打开若在同一事件内完成，Base UI 的 outside-press 会把新弹窗一起关掉；
  // 延后一帧再开确认弹窗，保证菜单先完成卸载。
  const openAfterMenuClose = (open: () => void) => {
    setMenuOpen(false);
    setTimeout(open, 60);
  };

  const handleSignOut = async () => {
    // 退出落点与刚退出的模式一致：本机回本机入口、云端回云端入口（浏览器只有云端）
    const target = mode === "LOCAL" && isDesktopEnv() ? "/login" : "/cloud";
    setPostSignOutPath(target);
    if (mode === "CLOUD") await cloudSignOut();
    else await signOut();
    toast.success("已退出登录");
    router.push(target);
  };

  const handleSwitchStore = async () => {
    if (!pendingStoreId) return;
    setSwitching(true);
    try {
      const res = await switchStore(pendingStoreId);
      if (res.ok) toast.success("已切换门店");
      else toast.error(res.error ?? "切换门店失败");
    } finally {
      setSwitching(false);
      setPendingStoreId(null);
    }
  };

  return (
    // 右留白用 --gutter-end（内容留白 + 滚动条占位），
    // 右侧的角色信息模块才能和下方内容列的右边界严格对齐
    <header className="material z-30 flex h-16 shrink-0 items-center gap-4 border-b border-border/50 pl-[var(--gutter)] pr-[var(--gutter-end)]">
      <Button variant="text" size="md" bareContent pressFeedback={false}
        type="button"
        onClick={() => openLookup()}
        aria-label={MEMBER_LOOKUP_HINT}
        className="flex h-9 flex-1 max-w-xl items-center gap-2 rounded-full bg-secondary/70 px-4 text-left text-body text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate">{MEMBER_LOOKUP_HINT}</span>
        <kbd className="shrink-0 rounded-full bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          {isMac ? "⌘K" : "Ctrl K"}
        </kbd>
      </Button>

      <NewMemberDialog open={newMemberOpen} onOpenChange={setNewMemberOpen} />

      <div className="ml-auto flex shrink-0 items-center gap-3">
        <Button size="md" onClick={() => setNewMemberOpen(true)}>
          <Plus className="h-4 w-4" />
          新建会员
        </Button>

        <ReminderBell />

        <ThemeToggle />

        <ClientDownloadIconButton />

        <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <Popover.Trigger
            render={
              <Button
                variant="text"
                size="md"
                bareContent
                pressFeedback={false}
                className={cn(
                  // max-w + 内部 truncate：名字过长时省略号收尾，不撑破胶囊边界
                  "group/user-menu flex h-auto max-w-[11rem] items-center gap-2 rounded-lg border border-border/60 bg-card px-2.5 py-1.5",
                  "hover:bg-secondary/60 focus-visible:ring-3 focus-visible:ring-ring/50",
                  "data-popup-open:border-ring data-popup-open:ring-3 data-popup-open:ring-ring/50"
                )}
              />
            }
          >
            <Avatar className="h-7 w-7">
              <AvatarImage src={avatarSrc ?? undefined} alt="当前账号头像" />
              <AvatarFallback className="bg-primary-soft text-[12px] font-semibold text-primary-ink">
                {name.slice(0, 1)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 truncate text-caption font-medium text-foreground">{name}</div>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-data-popup-open/user-menu:rotate-180" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align="end"
              sideOffset={8}
              collisionPadding={8}
              className="z-[80]"
            >
              <Popover.Popup
                className={cn(
                  "origin-(--transform-origin) w-56 rounded-popover border border-border/60 bg-popover p-1.5 text-popover-foreground shadow-popover outline-none",
                  "duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
                )}
              >
                <Popover.Title className="sr-only">账号菜单</Popover.Title>
                <div className="flex items-center gap-2.5 border-b border-border/60 px-2.5 py-2 pb-2.5">
                  <Avatar className="h-9 w-9">
                    <AvatarImage src={avatarSrc ?? undefined} alt="当前账号头像" />
                    <AvatarFallback className="bg-primary-soft text-sm font-semibold text-primary-ink">
                      {name.slice(0, 1)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {name}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {user?.username}
                    </div>
                  </div>
                </div>
                {mode === "CLOUD" && stores.length > 1 && (
                  <div className="border-b border-border/60 py-1">
                    <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">切换门店</div>
                    {stores.map((s) => (
                      <Button
                        key={s.id}
                        variant="text"
                        size="md"
                        bareContent
                        disabled={s.id === storeId}
                        onClick={() => openAfterMenuClose(() => setPendingStoreId(s.id))}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
                      >
                        <span className="truncate">{s.name}</span>
                        {s.id === storeId && <span className="text-[11px] text-primary-ink">当前</span>}
                      </Button>
                    ))}
                  </div>
                )}
                <div className="pt-1">
                  <Button variant="text" size="md" bareContent
                    type="button"
                    onClick={() => openAfterMenuClose(() => setConfirmOpen(true))}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors outline-none hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <LogOut className="h-4 w-4" />
                    退出登录
                  </Button>
                </div>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>退出登录</DialogTitle>
          </DialogHeader>
          <p className="text-sm leading-relaxed text-muted-foreground">
            退出后将返回当前使用模式的登录入口，如需继续使用请重新登录。
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" data-offline-allowed onClick={() => setConfirmOpen(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button
              variant="text" danger
              data-offline-allowed
              onClick={() => {
                setConfirmOpen(false);
                handleSignOut();
              }}
            >
              <LogOut className="h-4 w-4" />
              退出登录
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={pendingStoreId !== null} onOpenChange={(open) => !open && setPendingStoreId(null)}>
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>切换门店</DialogTitle>
          </DialogHeader>
          <p className="text-sm leading-relaxed text-muted-foreground">
            切换将清空当前未保存内容，并退出到新门店上下文；确认继续？
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" data-offline-allowed onClick={() => setPendingStoreId(null)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button loading={switching} loadingLabel="切换中…" onClick={handleSwitchStore}>
              确认切换
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </header>
  );
}

// 提醒铃铛：轮询待处理提醒数（60s），点击进入提醒中心。
// 与 ThemeToggle 同为顶栏「单一图标按钮」（text + iconOnly + 32px），
// 待处理提醒的跳动动画只作用于铃铛图标（reminder-bell-nudge），
// 不作用于按钮外壳 —— 外壳的 hover 底色与下压反馈必须与明暗切换按钮完全一致。
// 角标（.reminder-bell-badge）以按钮本体为包含块外扩定位，铃铛跳动时不遮挡图标。
function ReminderBell() {
  const router = useRouter();
  const [count, setCount] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = () =>
      listReminders({ status: "PENDING" })
        .then((r) => {
          if (alive) setCount(r.total);
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <Button
      variant="text"
      size="md" iconOnly
      onClick={() => router.push("/reminders")}
      title="提醒中心"
      aria-label={count > 0 ? `提醒中心，${count} 条待处理提醒` : "提醒中心"}
      className="relative text-muted-foreground hover:text-foreground"
    >
      <Bell
        className={cn("h-4 w-4", count > 0 && "reminder-bell-nudge")}
        aria-hidden="true"
      />
      {count > 0 && (
        <span aria-hidden="true" className="reminder-bell-badge">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Button>
  );
}
