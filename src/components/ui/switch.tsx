"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { Hint } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

type SwitchProps = {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
  "aria-label"?: string;
};

/** 全站统一开关：与权限勾选、偏好开关共用同一外观与焦点行为 */
export function Switch({
  checked,
  defaultChecked,
  onCheckedChange,
  disabled,
  id,
  className,
  "aria-label": ariaLabel,
}: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      id={id}
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={(next) => onCheckedChange?.(next)}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full bg-muted-foreground/30 transition-colors outline-none",
        "focus-visible:ring-3 focus-visible:ring-ring/50",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "data-[checked]:bg-primary",
        className
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block size-5 translate-x-0.5 rounded-full bg-background shadow-sm transition-transform",
          "data-[checked]:translate-x-[22px]"
        )}
      />
    </SwitchPrimitive.Root>
  );
}

type SwitchFieldStatus = {
  tone: "pending" | "saved" | "error";
  text: string;
};

type SwitchFieldProps = {
  label: string;
  description?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  status?: SwitchFieldStatus;
};

/** 设置行：左侧标题与说明，右侧开关与行内保存状态（成功不弹 toast） */
export function SwitchField({
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
  id,
  status,
}: SwitchFieldProps) {
  return (
    <div className="flex items-start justify-between gap-6 py-3">
      <div className="min-w-0 space-y-1">
        <div className="relative inline-block pr-5">
          <span className="text-body font-medium">{label}</span>
          {description ? <Hint>{description}</Hint> : null}
        </div>
        {status ? (
          <p
            className={cn(
              "text-caption",
              status.tone === "error"
                ? "text-destructive"
                : status.tone === "saved"
                  ? "text-success"
                  : "text-muted-foreground"
            )}
            aria-live="polite"
          >
            {status.text}
          </p>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-label={label}
        className="mt-0.5"
      />
    </div>
  );
}
