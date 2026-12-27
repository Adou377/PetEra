"use client";

import * as React from "react";
import { Check, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type FormActionsProps = {
  /** 取消回调（通常是关闭弹窗 / 重置表单） */
  onCancel: () => void;
  /** 提交回调 */
  onSubmit: () => void;
  /** 提交中：禁用取消与提交按钮 */
  pending?: boolean;
  /** 取消按钮文案，默认「取消」 */
  cancelLabel?: React.ReactNode;
  /** 提交按钮文案（非提交中状态） */
  submitLabel: React.ReactNode;
  /** 提交中按钮文案；不传则沿用 submitLabel */
  pendingLabel?: React.ReactNode;
  /** 提交按钮图标；传 null 可去掉默认图标 */
  submitIcon?: React.ReactNode;
  /** 取消按钮图标；传 null 可去掉默认图标 */
  cancelIcon?: React.ReactNode;
  /** 提交按钮样式变体 */
  submitVariant?: React.ComponentProps<typeof Button>["variant"];
  /** 提交按钮危险语义色（与 submitVariant 正交） */
  submitDanger?: boolean;
  /** 额外禁用提交按钮（如条件未满足） */
  submitDisabled?: boolean;
  /** 额外禁用取消按钮 */
  cancelDisabled?: boolean;
  /** 覆盖外层间距 / 对齐，如 "pt-1" */
  className?: string;
};

/** 表单 / 弹窗底部通用操作区：取消 + 提交（含 pending 态） */
export function FormActions({
  onCancel,
  onSubmit,
  pending = false,
  cancelLabel = "取消",
  submitLabel,
  pendingLabel,
  submitIcon,
  cancelIcon,
  submitVariant = "primary",
  submitDanger = false,
  submitDisabled = false,
  cancelDisabled = false,
  className,
}: FormActionsProps) {
  return (
    <div className={cn("flex justify-end gap-2 pt-2", className)}>
      <Button
        type="button"
        variant="secondary"
        onClick={onCancel}
        disabled={pending || cancelDisabled}
      >
        {cancelIcon === undefined ? <X className="h-4 w-4" /> : cancelIcon}
        {cancelLabel}
      </Button>
      <Button
        type="button"
        variant={submitVariant}
        danger={submitDanger}
        loading={pending}
        loadingLabel={pendingLabel}
        onClick={onSubmit}
        disabled={submitDisabled}
      >
        {submitIcon === undefined ? <Check className="h-4 w-4" /> : submitIcon}
        {submitLabel}
      </Button>
    </div>
  );
}
