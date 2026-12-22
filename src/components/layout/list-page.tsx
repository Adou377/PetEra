import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * 数据区滚动复位能力：由 DataTableShell 持有滚动体引用，Pagination 在换页 /
 * 换每页条数时调用，保证只复位表格体、不影响外层页面。
 */
type DataTableScrollApi = {
  setBody: (node: HTMLDivElement | null) => void;
  resetScroll: () => void;
};

const DataTableScrollContext = React.createContext<DataTableScrollApi | null>(null);

/** 获取所在数据区（DataTableShell）的滚动复位方法；不在骨架内时返回 null */
export function useDataTableScrollReset() {
  return React.useContext(DataTableScrollContext)?.resetScroll ?? null;
}

/**
 * 列表页统一骨架（方案 A）。
 *
 * 高度链路：AppShell（100vh）→ main（flex-1 min-h-0）→ PageTransition（h-full）
 * → ListPageShell（h-full min-h-0）→ DataTableShell（flex-1 min-h-0）。
 * 全程只用 flex + min-h-0 计算，不写死高度，因此与侧栏 / 顶栏尺寸无关。
 *
 * 结构约定：
 *   ListPageShell
 *   ├─ ListPageHeader / ListPageToolbar  固定，不参与滚动
 *   └─ DataTableShell
 *      ├─ DataTableBody                  数据区内部滚动，表头 sticky
 *      └─ DataTableFooter                分页固定在容器底部
 */

/** 列表页根容器：撑满内容区，头部固定 + 数据区吃满剩余高度 */
export function ListPageShell({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div className={cn("flex h-full min-h-0 min-w-0 flex-col gap-4", className)} {...props}>
      {children}
    </div>
  );
}

/** 顶部固定区：标题 / Tabs / 操作按钮 / 筛选条都放在这里 */
export function ListPageHeader({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div className={cn("flex shrink-0 flex-col gap-3", className)} {...props}>
      {children}
    </div>
  );
}

/** 头部单行工具条：左侧 Tabs 或标题，右侧操作按钮；窄窗口自动换行 */
export function ListPageToolbar({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-wrap items-center justify-between gap-2", className)}
      {...props}
    >
      {children}
    </div>
  );
}

/** 数据区外壳：内部滚动 + 底部分页，圆角裁切由自身负责 */
export function DataTableShell({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  const bodyRef = React.useRef<HTMLDivElement | null>(null);

  const scrollApi = React.useMemo<DataTableScrollApi>(
    () => ({
      setBody: (node) => {
        bodyRef.current = node;
      },
      resetScroll: () => {
        const el = bodyRef.current;
        if (!el) return;
        el.scrollTop = 0;
        // 新一页数据渲染后行高可能变化，下一帧再补一次，确保停在第一条
        requestAnimationFrame(() => {
          if (bodyRef.current) bodyRef.current.scrollTop = 0;
        });
      },
    }),
    []
  );

  return (
    <DataTableScrollContext.Provider value={scrollApi}>
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/60 bg-card",
          className
        )}
        {...props}
      >
        {children}
      </div>
    </DataTableScrollContext.Provider>
  );
}

/**
 * 数据区滚动体：
 * - min-h-0 + flex-1 让表格吃满剩余高度并内部滚动；
 * - overscroll-contain 防止滚轮把滚动传递给页面，避免双滚动条；
 * - scrollbar-gutter:stable 预留滚动条宽度，避免横向抖动；
 * - thead sticky 表头固定（背景放在 thead 上，行内 th 的透明背景不会露出内容）。
 */
export function DataTableBody({
  ref: externalRef,
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  const scrollApi = React.useContext(DataTableScrollContext);
  // React 19 ref-as-prop：合并外部 ref（虚拟滚动需要拿到滚动容器）与内部滚动复位 ref
  const bodyRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      scrollApi?.setBody(node);
      if (typeof externalRef === "function") externalRef(node);
      else if (externalRef) externalRef.current = node;
    },
    [scrollApi, externalRef]
  );

  return (
    <div
      ref={bodyRef}
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain [scrollbar-gutter:stable]",
        // Chrome 不支持直接在 thead 上 sticky，必须落到 th 单元格；
        // th 自身需要不透明背景，否则滚动时行内容会透出
        "[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-card",
        "[&_thead_th]:border-b [&_thead_th]:border-border/60",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/** 分页条：固定在数据区底部，不随行滚动，也不会被横向滚动条遮挡 */
export function DataTableFooter({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "shrink-0 border-t border-border/60 bg-card px-4 py-2",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/**
 * 空态 / 加载态 / 错误态：在数据区内部居中呈现，不撑高页面。
 * 作为 DataTableBody 的唯一子元素使用（h-full 撑满滚动体可视高度）。
 */
export function DataTableState({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col items-center justify-center gap-2 p-8 text-center text-body text-muted-foreground",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
