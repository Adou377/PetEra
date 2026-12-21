"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { Tooltip } from "@base-ui/react/tooltip"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { InfoIcon, XIcon } from "lucide-react"

function Dialog({
  disablePointerDismissal = true,
  ...props
}: DialogPrimitive.Root.Props) {
  return (
    <DialogPrimitive.Root
      data-slot="dialog"
      disablePointerDismissal={disablePointerDismissal}
      {...props}
    />
  )
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

// 弹窗尺寸语义档：按「内容是什么」选档，调用方不再猜像素。
// 最小窗口 1500×700，宽度宽裕；高度由 max-h-[90dvh] 统一兜底。
const DIALOG_SIZE_CLASS = {
  /** 确认 / 提示 / 轻操作 */
  confirm: "sm:max-w-[384px]",
  /** 单列短表单 */
  form: "sm:max-w-[480px]",
  /** 两列 / 中等表单 */
  formWide: "sm:max-w-[640px]",
  /** 宽表单 */
  wide: "sm:max-w-[760px]",
  /** 复杂表单 / 两栏工作区，通常搭配 layout="split" */
  workspace: "sm:max-w-[900px]",
} as const

const SCROLLBAR_CLASS =
  "[&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-thumb]:bg-clip-padding [&::-webkit-scrollbar-corner]:bg-transparent"

function DialogContent({
  className,
  bodyClassName,
  size = "form",
  layout = "default",
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  bodyClassName?: string
  size?: keyof typeof DIALOG_SIZE_CLASS
  layout?: "default" | "split"
}) {
  const isSplit = layout === "split"
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        data-layout={layout}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl bg-popover text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          DIALOG_SIZE_CLASS[size],
          className
        )}
        {...props}
      >
        {/* 滚动与内边距放在内层：外层只负责圆角与裁剪，原生滚动条才不会盖住右上/右下圆角。
            split 布局下滚动下放到左栏（DialogSplitMain），body 本身不再滚动，避免嵌套滚动。 */}
        <div
          data-slot="dialog-body"
          className={cn(
            "flex max-h-[90dvh] min-h-0 w-full flex-col gap-5 overflow-x-hidden px-6 pb-6 pt-0",
            isSplit ? "overflow-hidden" : "overflow-y-auto overscroll-contain",
            !isSplit && SCROLLBAR_CLASS,
            bodyClassName
          )}
        >
          {children}
        </div>
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-2.5 right-4 z-20"
                size="icon-sm"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

// 吸顶：标题区域脱离内容滚动，关闭按钮始终与标题同屏。
// dialog-body 不设顶部内边距（pt-0），由 header 自己承担，避免 sticky 被负外边距钳制后压住正文；
// 横向用负边距抵消 px-6，让背景与分隔线铺满弹窗整宽。
function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        "sticky top-0 z-10 -mx-6 flex shrink-0 flex-col gap-1.5 border-b border-border/60 bg-popover px-6 pt-4 pb-3 pr-12",
        className
      )}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        // 操作区与表头同底色（bg-popover）+ 同款细线（border-border/60），
        // 不再是独立灰底托盘：原先 bg-muted/50 在表头（白底）与正文之间
        // 切出第三块色面，与表头不对称，是"操作区过大、违和"的主因。
        // -mt-2：正文与分隔线之间留 12px（原 gap-5 的 20px 再叠内边距会空出一大片）。
        // py-3：按钮上下各 12px，操作区高度由 65px 收到 57px。
        // -mb-6 与 dialog-body 的 pb-6 抵消，底边仍贴到弹窗底沿。
        "-mx-6 -mb-6 -mt-2 flex shrink-0 flex-col-reverse gap-2 rounded-b-xl border-t border-border/60 bg-popover px-6 py-3 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

/**
 * 标题旁的说明图标：箭头式的副标题统一收进 Tooltip，避免每个弹窗都占一行。
 * 提示内容需与弹窗当前用途一致（功能变更时同步更新文案）。
 */
function DialogHint({
  className,
  children,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={120}
        data-slot="dialog-hint"
        aria-label="查看说明"
        className={cn(
          "inline-flex h-4 w-4 shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
          className
        )}
        {...props}
      >
        <InfoIcon className="h-3.5 w-3.5" />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={6} className="z-[70]">
          <Tooltip.Popup className="max-w-64 rounded-lg bg-foreground px-2.5 py-1.5 text-caption leading-relaxed text-background shadow-md">
            {children}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

function DialogTitle({
  className,
  hint,
  children,
  ...props
}: DialogPrimitive.Title.Props & { hint?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-1.5">
      <DialogPrimitive.Title
        data-slot="dialog-title"
        className={cn(
          "font-heading text-base leading-none font-medium",
          className
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Title>
      {hint ? <DialogHint>{hint}</DialogHint> : null}
    </div>
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

// 两栏工作区：左栏输入区单一滚动，右栏摘要 / 结算区常驻。
// 仅配合 layout="split" 使用：结构按 header → DialogSplit（Main + Aside）→ footer 平铺。
function DialogSplit({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-split"
      className={cn("flex min-h-0 flex-1 flex-col sm:flex-row", className)}
      {...props}
    />
  )
}

function DialogSplitMain({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-split-main"
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain pr-1",
        SCROLLBAR_CLASS,
        className
      )}
      {...props}
    />
  )
}

function DialogSplitAside({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-split-aside"
      className={cn(
        "w-full shrink-0 overflow-y-auto overscroll-contain border-t border-border/60 pt-5 sm:w-[300px] sm:border-t-0 sm:border-l sm:pl-5 sm:pt-0",
        SCROLLBAR_CLASS,
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSplit,
  DialogSplitAside,
  DialogSplitMain,
  DialogTitle,
  DialogTrigger,
}
