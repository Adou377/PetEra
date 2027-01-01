"use client"

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

/**
 * 三种形态：
 * - default：品牌胶囊，页面级导航
 * - soft：品牌色柔底胶囊，主题切换这类「要能看出明暗差异」的控件
 * - line：下划线，详情抽屉 / 设置这类二级内容
 *
 * stretch 控制宽度策略，页面里不用再手写 w-full / flex-1：
 * - none：按内容宽度（分类筛选这类条目多的场景）
 * - full：撑满并等分
 * - responsive：窄屏撑满等分，sm 以上按内容宽度
 *
 * wrap 控制换行布局（仅 default / soft 支持，line 下划线变体的底边与指示器基于单行设计）：
 * 打开后列表高度自适应（min-h-10），行间距 gap-y-1，选中底板随激活项跨行滑动；
 * 宽度仍受父容器约束（w-fit + max-w-full），容器不足时自动折行。
 */
const tabsListVariants = cva(
  "group/tabs-list relative inline-flex w-fit items-center justify-center text-muted-foreground group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
  {
    variants: {
      variant: {
        default: "h-10 gap-1 rounded-card bg-muted p-1",
        soft: "h-10 gap-1 rounded-card bg-muted/60 p-1",
        line: "gap-6 rounded-none border-b border-border bg-transparent p-0",
      },
      stretch: {
        none: "",
        full: "w-full",
        responsive: "w-full sm:w-fit",
      },
    },
    defaultVariants: {
      variant: "default",
      stretch: "none",
    },
  }
)

/**
 * 跟随选中项横向滑动的底板：
 * - default：白色胶囊底，承载选中态的背景/描边/阴影
 * - soft：品牌色柔底 + 品牌色描边（深色主题下 bg-card 白块在 bg-muted 上几乎看不出边界，
 *   读起来像"贴了一块补丁"；soft 用 bg-primary-soft + ring-primary/25 两种主题下都有清晰边界）
 * - line：底部 2px 品牌色横条
 * 位置来自 Base UI 写入的 --active-tab-* 变量，用 left/width 过渡实现滑动。
 */
const tabsIndicatorVariants = cva(
  "pointer-events-none absolute left-[var(--active-tab-left)] top-[var(--active-tab-top)] h-[var(--active-tab-height)] w-[var(--active-tab-width)] transition-[left,top,width,height] duration-200 ease-out",
  {
    variants: {
      variant: {
        default: "rounded-control bg-card shadow-sm ring-1 ring-primary/20",
        soft: "rounded-control bg-primary-soft ring-1 ring-primary/25",
        line: "top-auto -bottom-px h-0.5 rounded-full bg-primary",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  stretch = "none",
  wrap = false,
  children,
  ...props
}: TabsPrimitive.List.Props &
  VariantProps<typeof tabsListVariants> & {
    /** 允许标签换行显示（仅 default / soft 支持；line 变体忽略） */
    wrap?: boolean;
  }) {
  if (process.env.NODE_ENV !== "production" && wrap && variant === "line") {
    console.warn(
      '[Tabs] variant="line" 不支持 wrap（换行），已忽略 wrap；请改用 default / soft 变体。'
    );
  }
  const wrapped = wrap && variant !== "line";
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      data-stretch={stretch}
      data-wrap={wrapped ? "" : undefined}
      className={cn(
        tabsListVariants({ variant, stretch }),
        wrapped && "h-auto min-h-10 max-w-full flex-wrap content-center gap-y-1",
        className
      )}
      {...props}
    >
      <TabsPrimitive.Indicator
        data-slot="tabs-indicator"
        renderBeforeHydration
        className={tabsIndicatorVariants({ variant })}
      />
      {children}
    </TabsPrimitive.List>
  )
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-control border border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-[color,background-color,box-shadow] outline-none select-none hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-vertical/tabs:h-auto group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start",
        "group-data-[stretch=full]/tabs-list:flex-1 group-data-[stretch=responsive]/tabs-list:flex-1 sm:group-data-[stretch=responsive]/tabs-list:flex-none",
        // 品牌胶囊：选中态背景由 TabsIndicator 滑动底板承载，这里只切换文字色
        "group-data-[variant=default]/tabs-list:data-active:text-primary-ink group-data-[variant=default]/tabs-list:data-active:hover:text-primary-ink",
        // 品牌色柔底：同样只切文字色，底板由 TabsIndicator 承载
        "group-data-[variant=soft]/tabs-list:data-active:text-primary-ink group-data-[variant=soft]/tabs-list:data-active:hover:text-primary-ink",
        // 下划线：选中态色条同样由滑动底板承载
        "group-data-[variant=line]/tabs-list:h-10 group-data-[variant=line]/tabs-list:rounded-none group-data-[variant=line]/tabs-list:px-0.5 group-data-[variant=line]/tabs-list:data-active:text-foreground group-data-[variant=line]/tabs-list:data-active:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
