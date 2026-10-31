"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { BookOpen, Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { BrandIcon } from "@/components/brand/brand-icon";
import { LetterContent } from "@/components/help/letter-content";
import { useAuth } from "@/providers/auth-provider";

const READ_KEY_PREFIX = "petera.letter.read";

type LetterDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 传入时在底部显示「查看使用手册」按钮（首次登录引导用） */
  onViewManual?: () => void;
};

/** 「致用户的一封信」弹窗：首登引导与帮助中心入口共用同一套内容与样式 */
export function LetterDialog({ open, onOpenChange, onViewManual }: LetterDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <BrandIcon className="h-9 w-9 shrink-0" />
            <div>
              <DialogTitle>致用户的一封信</DialogTitle>
              <DialogDescription>写在开始使用之前，来自宠纪 PetEra 开发者</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <LetterContent />

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onViewManual && (
            <Button variant="outline" onClick={onViewManual}>
              <BookOpen className="h-4 w-4" />
              查看使用手册
            </Button>
          )}
          <Button onClick={() => onOpenChange(false)}>
            <Check className="h-4 w-4" />
            我知道了
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 老板首次登录展示「致用户的一封信」。
 * 已读标记按账号存 localStorage：同一账号只自动弹一次，
 * 之后可从帮助中心的「致用户的一封信」入口重看。员工（STAFF）不弹。
 */
export function BossLetterOnboarding() {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // 同一次会话内只尝试弹一次，避免关闭后因依赖变化再次弹出
  const shownInSession = useRef(false);

  const storageKey = user ? `${READ_KEY_PREFIX}.${user.id}` : null;

  useEffect(() => {
    if (loading || !user || user.role !== "BOSS" || !storageKey) return;
    // 已经主动进入帮助中心的，不再用弹窗打断
    if (pathname.startsWith("/help")) return;
    if (shownInSession.current) return;

    let read = false;
    try {
      read = localStorage.getItem(storageKey) === "1";
    } catch {
      // localStorage 不可用时按已读处理，避免每次登录都弹
      read = true;
    }
    if (read) return;

    // 真正弹出后再标记：StrictMode 下 effect 会执行两次，
    // 提前标记会让第一次的定时器被 cleanup 清掉后不再重排
    const timer = setTimeout(() => {
      shownInSession.current = true;
      setOpen(true);
    }, 800);
    return () => clearTimeout(timer);
  }, [loading, user, storageKey, pathname]);

  const markRead = () => {
    if (!storageKey) return;
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      /* ignore */
    }
  };

  return (
    <LetterDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // 关闭即视为已读：避免每次登录都再弹一次，之后可从帮助中心重看
        if (!next) markRead();
      }}
      onViewManual={() => {
        markRead();
        setOpen(false);
        router.push("/help");
      }}
    />
  );
}
