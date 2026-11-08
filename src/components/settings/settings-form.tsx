"use client";

import type { ReactNode } from "react";
import { AlertCircle, Check, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** 各设置子页统一的容器宽度与间距 */
export function SettingsSection({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("max-w-3xl space-y-5", className)}>{children}</div>;
}

export function SettingsCard({
  title,
  description,
  children,
  className,
  tone = "default",
  badge,
  footer,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
  tone?: "default" | "danger";
  /** 标题右侧的小标记，例如「未保存」 */
  badge?: ReactNode;
  /** 卡片底部操作行，与内容用分隔线隔开 */
  footer?: ReactNode;
}) {
  return (
    <section
      className={cn(
        "rounded-xl bg-card ring-1",
        tone === "danger" ? "ring-destructive/20" : "ring-foreground/10",
        className
      )}
    >
      <div className="p-6">
        {title ? (
          <div className="mb-3 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={cn("text-body font-medium", tone === "danger" && "text-destructive")}>
                {title}
              </h2>
              {badge}
            </div>
            {description ? (
              <p className="text-caption leading-relaxed text-muted-foreground">{description}</p>
            ) : null}
          </div>
        ) : null}
        {children}
      </div>
      {footer ? (
        <div className="border-t border-border/60 px-6 py-3">{footer}</div>
      ) : null}
    </section>
  );
}

export function SettingsField({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-0">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error ? (
        <p className="mt-1 text-caption leading-relaxed text-muted-foreground">{hint}</p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-caption text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** 滚动并聚焦到第一个校验失败的字段，避免只弹 toast 让用户在长页里找 */
export function focusInvalidField(id: string) {
  const element = document.getElementById(id);
  if (!element) return;
  element.scrollIntoView({ block: "center", behavior: "smooth" });
  if (element instanceof HTMLElement) element.focus({ preventScroll: true });
}

/** 保存结果：idle=还没保存过，saved=上次保存成功，error=上次保存失败 */
export type SettingsSaveOutcome = "idle" | "saved" | "error";

/** 卡片标题旁的小标记：这张卡里有改动尚未提交 */
export function SettingsDirtyBadge() {
  return (
    <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-caption font-medium text-amber-700">
      未保存
    </span>
  );
}

/**
 * 卡片底部操作行（保存单位 = 一张卡）：
 * - 按钮就在被编辑的字段下方，改哪张卡就点哪张卡的保存，不需要回到页面顶部
 * - 未改动时按钮常驻但禁用，位置稳定、可预判；改动后按钮启用并出现「未保存」标记
 * - 成功只在原位置显示绿色「已保存」，不弹 toast；失败保留输入，主按钮原位变「重试保存」
 */
export function SettingsCardFooter({
  dirty,
  pending,
  outcome,
  errorMessage,
  onSave,
  onReset,
  saveLabel = "保存修改",
}: {
  dirty: boolean;
  pending: boolean;
  outcome: SettingsSaveOutcome;
  errorMessage?: string | null;
  onSave: () => void;
  onReset: () => void;
  saveLabel?: string;
}) {
  const display: "clean" | "dirty" | "saving" | "saved" | "error" = pending
    ? "saving"
    : outcome === "error"
      ? "error"
      : dirty
        ? "dirty"
        : outcome === "saved"
          ? "saved"
          : "clean";

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-2" role="status" aria-live="polite">
        {display === "saving" ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : display === "saved" ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-success" />
        ) : display === "error" ? (
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
        ) : display === "dirty" ? (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
        ) : null}
        {display !== "clean" ? (
          <span
            className={cn(
              "truncate text-caption",
              display === "error"
                ? "text-destructive"
                : display === "saved"
                  ? "text-success"
                  : "text-muted-foreground"
            )}
            title={display === "error" ? errorMessage ?? undefined : undefined}
          >
            {display === "saving"
              ? "正在保存…"
              : display === "error"
                ? `保存失败：${errorMessage ?? "请重试"}`
                : display === "saved"
                  ? "已保存"
                  : "有未保存的修改"}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onReset} disabled={!dirty || pending}>
          撤销修改
        </Button>
        <Button size="sm" className="min-w-[7.5rem]" onClick={onSave} disabled={!dirty || pending}>
          {display === "saving" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : display === "error" ? (
            <RefreshCw className="h-4 w-4" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          {display === "saving" ? "保存中…" : display === "error" ? "重试保存" : saveLabel}
        </Button>
      </div>
    </div>
  );
}

/** 表单卡：内容 + 底部保存行，保证「保存单位 = 这张卡」的语义在视觉上也成立 */
export function SettingsFormCard({
  title,
  description,
  tone,
  className,
  dirty,
  pending,
  outcome,
  errorMessage,
  onSave,
  onReset,
  saveLabel,
  children,
}: {
  title: string;
  description?: string;
  tone?: "default" | "danger";
  className?: string;
  dirty: boolean;
  pending: boolean;
  outcome: SettingsSaveOutcome;
  errorMessage?: string | null;
  onSave: () => void;
  onReset: () => void;
  saveLabel?: string;
  children: ReactNode;
}) {
  return (
    <SettingsCard
      title={title}
      description={description}
      tone={tone}
      className={className}
      badge={dirty ? <SettingsDirtyBadge /> : null}
      footer={
        <SettingsCardFooter
          dirty={dirty}
          pending={pending}
          outcome={outcome}
          errorMessage={errorMessage}
          onSave={onSave}
          onReset={onReset}
          saveLabel={saveLabel}
        />
      }
    >
      {children}
    </SettingsCard>
  );
}
