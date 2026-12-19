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

// 统一弹窗尺寸：调用方不再各自写 max-w-*，保证 1024×768 下均不出视口
const DIALOG_SIZE_CLASS = {
  sm: "sm:max-w-[384px]",
  md: "sm:max-w-[480px]",
  lg: "sm:max-w-[640px]",
  xl: "sm:max-w-[760px]",
  "2xl": "sm:max-w-[900px]",
} as const

function DialogContent({
  className,
  bodyClassName,
  size = "md",
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  bodyClassName?: string
  size?: keyof typeof DIALOG_SIZE_CLASS
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl bg-popover text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          DIALOG_SIZE_CLASS[size],
          className
        )}
        {...props}
      >
        {/* 滚动与内边距放在内层：外层只负责圆角与裁剪，原生滚动条才不会盖住右上/右下圆角 */}
        <div
          data-slot="dialog-body"
          className={cn(
            "flex max-h-[90dvh] min-h-0 w-full flex-col gap-5 overflow-x-hidden overflow-y-auto overscroll-contain px-6 pb-6 pt-0 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-thumb]:bg-clip-padding [&::-webkit-scrollbar-corner]:bg-transparent",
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
        "-mx-6 -mb-6 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-6 sm:flex-row sm:justify-end",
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

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
