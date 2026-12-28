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
import { toast } from "sonner";
import { useMemberLookup } from "@/providers/member-lookup-provider";
import { MEMBER_LOOKUP_HINT } from "@/lib/contract/member-lookup";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { NewMemberDialog } from "@/components/members/new-member-dialog";
import { listReminders } from "@/app/(app)/reminders/actions";

export function Topbar() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const { open: openLookup } = useMemberLookup();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [newMemberOpen, setNewMemberOpen] = useState(false);

  const name = user?.name || "老板";
  const avatarSrc = resolveAvatarSrc(user?.image);
  const isMac =
    typeof window !== "undefined" && window.desktop?.platform === "darwin";

  const handleSignOut = async () => {
    await signOut();
    toast.success("已退出登录");
    router.push("/login");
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
                <div className="pt-1">
                  <Button variant="text" size="md" bareContent
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmOpen(true);
                    }}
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
            退出后将返回登录页，如需继续使用请重新登录。
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button
              variant="text" danger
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
