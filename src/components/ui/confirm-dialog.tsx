"use client";

import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  /** 影响明细：建议用列表复述"将发生什么"，比一句"确定吗"更有效 */
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "destructive";
  pending?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  secondaryAction?: {
    label: string;
    onClick: () => void;
    pending?: boolean;
  };
};

/** 全站危险/不可撤销操作的统一确认弹窗 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "default",
  pending = false,
  confirmDisabled = false,
  onConfirm,
  secondaryAction,
}: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {description ? (
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
        {children ? <div className="text-caption leading-relaxed">{children}</div> : null}
        <DialogFooter>
          {secondaryAction ? (
            <Button
              variant="outline"
              disabled={pending || secondaryAction.pending}
              onClick={secondaryAction.onClick}
            >
              {secondaryAction.pending ? "保存中…" : secondaryAction.label}
            </Button>
          ) : null}
          <Button variant="secondary" disabled={pending} onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            variant="primary"
            danger={tone === "destructive"}
            loading={pending}
            loadingLabel="处理中…"
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
