"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, Plus, LogOut, Bell, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/providers/auth-provider";
import { toast } from "sonner";
import { SearchPalette } from "@/components/layout/search-palette";
import { listReminders } from "@/app/(app)/reminders/actions";

export function Topbar() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const name = user?.name || "老板";

  const handleSignOut = async () => {
    await signOut();
    toast.success("已退出登录");
    router.push("/login");
  };

  return (
    <header className="material z-30 flex h-16 shrink-0 items-center gap-4 border-b border-border/50 px-8">
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="flex h-9 max-w-xl flex-1 items-center gap-2 rounded-full border-none bg-secondary/70 px-4 text-left text-body text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="flex-1 truncate">搜索会员 / 订单 / 商品</span>
        <kbd className="shrink-0 rounded-full bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          ⌘K
        </kbd>
      </button>

      <SearchPalette open={paletteOpen} onOpenChange={setPaletteOpen} />

      <div className="ml-auto flex items-center gap-3">
        <Button size="default" nativeButton={false} render={<Link href="/members?new=1" />}>
          <Plus className="h-4 w-4" />
          新建会员
        </Button>

        <ReminderBell />

        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-card px-2.5 py-1.5">
          <Avatar className="h-7 w-7">
            <AvatarFallback className="bg-primary-soft text-[12px] font-semibold text-primary">
              {name.slice(0, 1)}
            </AvatarFallback>
          </Avatar>
          <div className="text-caption font-medium text-foreground">{name}</div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={() => setConfirmOpen(true)}
          title="退出登录"
          className="text-muted-foreground hover:text-foreground"
        >
          <LogOut className="h-4 w-4" />
        </Button>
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
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button
              variant="destructive"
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

// 提醒铃铛：轮询待处理提醒数（60s），点击进入提醒中心
function ReminderBell() {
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
      variant="ghost"
      size="icon"
      nativeButton={false}
      render={<Link href="/reminders" />}
      title="提醒中心"
      className="relative text-muted-foreground hover:text-foreground"
    >
      <Bell className="h-4 w-4" />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Button>
  );
}
