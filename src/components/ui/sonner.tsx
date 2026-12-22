"use client"

import { Toaster as Sonner, type ToasterProps } from "sonner"
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from "lucide-react"

import { useTheme } from "@/providers/theme-provider"

// Toaster 跟随**应用主题**（不是 next-themes，也不是写死的 light）。
//
// 2026-12-22（M6）修的两个问题：
// 1. 原来固定 theme="light" —— 深色模式下会弹出浅色 toast，在暗底界面里非常刺眼。
// 2. sonner 内置的 error 文字色（#E60000）在它自己的浅红底（#FFF0F0）上只有 4.35:1，
//    差一点点不达 WCAG AA（4.5:1）—— 改用项目自己的 --destructive token（4.91:1）。
const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedMode } = useTheme()

  return (
    <Sonner
      theme={resolvedMode}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="animate-spin size-4" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          // richColors 下 sonner 用这组变量上色 —— 全部对齐项目语义 token，
          // 保证 toast 与页面里的 success / destructive 同色同源，且对比度已按 WCAG AA 校准。
          "--success-text": "var(--success)",
          "--error-text": "var(--destructive)",
          "--warning-text": "var(--warning)",
          "--info-text": "var(--info)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
