"use client";

import * as React from "react";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * PetEra 全站唯一按钮实现（v0.3 通用规范）。
 *
 * 正交维度：variant（视觉层级）× danger（语义色）× size（高度档）× iconOnly × shape × fullWidth
 * 交互状态：loading / success / pressed / expanded（后两者透传原生 aria-* 属性）
 * 内容过渡：默认 / 加载 / 成功三槽常驻 DOM 交叉淡入淡出，stableWidth 锁最宽槽宽防布局抖动
 * 交互反馈：hover 手型光标 + 上浮 1px + 柔和投影；active 下压 1px（均由 globals.css 统一控制过渡）
 */
/** 复合控件（bareContent）只继承交互基底，不注入按钮排版/视觉类，避免破坏整卡原布局 */
const bareInteractionBase =
  "petera-button group/button relative transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

const buttonVariants = cva(
  [
    "group/button petera-button relative inline-flex shrink-0 items-center justify-center",
    "rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap",
    "transition-all outline-none select-none",
    "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
    "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
    "dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    "disabled:pointer-events-none disabled:opacity-50",
    "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
  ],
  {
    variants: {
      variant: {
        // 浅色主题白字需 ≥4.5:1：跟随主题色相在 oklch 空间加深至 86%（原 bg-primary 白字仅 3.26:1）；
        // 深色主题 --primary-foreground 为深棕字，沿用原 token 即可达标。
        primary:
          "bg-[color-mix(in_oklch,var(--primary)_86%,black)] text-primary-foreground hover:bg-[color-mix(in_oklch,var(--primary)_80%,black)] dark:bg-primary dark:hover:bg-primary-hover",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        text:
          "hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
        link: "text-primary-ink underline-offset-4 hover:underline",
      },
      danger: {
        true: "",
        false: "",
      },
      size: {
        sm: "h-7 gap-1 rounded-md px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5",
        md: "h-8 gap-1.5 px-2.5 text-sm has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        lg: "h-10 gap-2 rounded-xl px-4 text-[15px] font-semibold has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
      },
      iconOnly: {
        true: "aspect-square px-0 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0",
        false: "",
      },
      shape: {
        default: "",
        pill: "rounded-full",
      },
      fullWidth: {
        true: "w-full",
        false: "",
      },
      /** 文本按钮 hover 是否铺浅底：工具栏/图标按钮保留；取消/清空等行内文字操作关闭 */
      hoverSurface: {
        true: "",
        false: "",
      },
    },
    compoundVariants: [
      {
        variant: "text",
        hoverSurface: true,
        class: "hover:bg-muted dark:hover:bg-muted/50",
      },
      {
        variant: "primary",
        danger: true,
        class: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
      },
      {
        variant: "secondary",
        danger: true,
        class:
          "bg-destructive/10 text-destructive hover:bg-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30",
      },
      {
        variant: "outline",
        danger: true,
        class:
          "border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10 dark:border-destructive/50",
      },
      {
        variant: "text",
        danger: true,
        class:
          "text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20",
      },
      {
        variant: "link",
        danger: true,
        class: "text-destructive hover:text-destructive hover:underline",
      },
    ],
    defaultVariants: {
      variant: "primary",
      danger: false,
      size: "md",
      iconOnly: false,
      shape: "default",
      fullWidth: false,
      hoverSurface: true,
    },
  }
);

type ButtonVisualState = "idle" | "loading" | "success";

function ButtonContent({
  state,
  children,
  loadingLabel,
  successLabel,
  contentKey,
  stableWidth,
}: {
  state: ButtonVisualState;
  children: React.ReactNode;
  loadingLabel?: React.ReactNode;
  successLabel?: React.ReactNode;
  contentKey?: string | number;
  stableWidth: boolean;
}) {
  return (
    <span
      className="petera-button-content"
      data-stable-width={stableWidth ? "true" : "false"}
    >
      <span
        key={contentKey}
        className="petera-button-slot petera-button-slot-enter"
        data-slot-name="idle"
        data-active={state === "idle" ? "true" : "false"}
        aria-hidden={state !== "idle" || undefined}
      >
        {children}
      </span>
      <span
        className="petera-button-slot"
        data-slot-name="loading"
        data-active={state === "loading" ? "true" : "false"}
        aria-hidden={state !== "loading" || undefined}
      >
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        {loadingLabel ?? children}
      </span>
      <span
        className="petera-button-slot"
        data-slot-name="success"
        data-active={state === "success" ? "true" : "false"}
        aria-hidden={state !== "success" || undefined}
      >
        <Check className="size-4" aria-hidden="true" />
        {successLabel ?? "已完成"}
      </span>
      <span className="sr-only" aria-live="polite">
        {state === "loading"
          ? (loadingLabel ?? "处理中")
          : state === "success"
            ? (successLabel ?? "已完成")
            : ""}
      </span>
    </span>
  );
}

export type ButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    /** 加载态：禁用交互防重复提交，显示 spinner 与 loadingLabel */
    loading?: boolean;
    /** 加载态文案，默认沿用 children */
    loadingLabel?: React.ReactNode;
    /** 成功态：禁用交互防重复提交，显示勾选与 successLabel */
    success?: boolean;
    /** 成功态文案，默认「已完成」 */
    successLabel?: React.ReactNode;
    /** 任意文案/金额变化时传入，触发内容淡入过渡 */
    contentKey?: string | number;
    /** 内容切换时锁定最宽槽宽，避免父布局抖动（结算等金额变化场景） */
    stableWidth?: boolean;
    /** 复合控件逃生舱：跳过内容槽包装，直接渲染 children（整卡可点 / 日历格子 / 单选选项等） */
    bareContent?: boolean;
    /** 复合控件逃生舱：关闭下压反馈（固定行高虚拟列表、分段单选组等位移会抖动的场景） */
    pressFeedback?: boolean;
    /** text 变体 hover 是否铺浅底，默认 true；取消/清空等纯文字操作设 false */
    hoverSurface?: boolean;
  };

function Button({
  className,
  variant = "primary",
  danger = false,
  size = "md",
  iconOnly = false,
  shape = "default",
  fullWidth = false,
  loading = false,
  loadingLabel,
  success = false,
  successLabel,
  contentKey,
  stableWidth = false,
  bareContent = false,
  pressFeedback = true,
  hoverSurface = true,
  disabled,
  children,
  render,
  nativeButton,
  ...props
}: ButtonProps) {
  const state: ButtonVisualState = success
    ? "success"
    : loading
      ? "loading"
      : "idle";
  const isAnchorRender =
    React.isValidElement(render) &&
    ((render.type as unknown) === "a" ||
      ("href" in (render.props as Record<string, unknown>)));
  // hover 浮起仅用于自带视觉外壳的按钮；复合控件（bareContent）、链接按钮与
  // 纯文字操作（text + hoverSurface=false）由调用方控制外观，hover 只变色/下划线
  const hoverElevation =
    !bareContent && variant !== "link" && !(variant === "text" && !hoverSurface);

  return (
    <ButtonPrimitive
      data-slot="button"
      data-button-state={state}
      data-busy={loading ? "true" : undefined}
      data-success={success ? "true" : undefined}
      data-press-feedback={pressFeedback ? undefined : "false"}
      data-hover-elevation={hoverElevation ? "true" : undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading || success}
      render={render}
      nativeButton={isAnchorRender ? false : nativeButton}
      className={
        bareContent
          ? cn(bareInteractionBase, className)
          : cn(
              buttonVariants({
                variant,
                danger,
                size,
                iconOnly,
                shape,
                fullWidth,
                hoverSurface,
                className,
              })
            )
      }
      {...props}
    >
      {bareContent ? (
        children
      ) : (
        <ButtonContent
          state={state}
          loadingLabel={loadingLabel}
          successLabel={successLabel}
          contentKey={contentKey}
          stableWidth={stableWidth}
        >
          {children}
        </ButtonContent>
      )}
    </ButtonPrimitive>
  );
}

export { Button, buttonVariants };
