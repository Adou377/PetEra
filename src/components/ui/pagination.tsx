"use client";

import { useCallback, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import { useDataTableScrollReset } from "@/components/layout/list-page";
import { cn } from "@/lib/utils";

/**
 * Pagination —— 全站统一分页控件。
 *
 * 左侧展示总数，右侧为上一页 / 页码 / 下一页。页码过多时自动省略中间页。
 * 即使只有一页或 0 条也会渲染（翻页按钮置灰），保证分页控件始终可见。
 * 支持受控用法：由调用方维护 page（从 1 开始）与 pageSize。
 *
 * 传入 onPageSizeChange 后会展示「每页 X 条」选择器；选择器切换时自动回到第一页。
 * 每页条数固定为 10 / 20 / 50 / 100，默认 10 条，通过 usePageSize 统一持久化到
 * localStorage，全站分页共用同一偏好。
 */

/** 每页条数固定选项，全站统一，不再逐页自定义 */
export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

/** 每页条数默认值（无本地偏好或旧偏好非法时使用） */
export const DEFAULT_PAGE_SIZE = 10;

const PAGE_SIZE_STORAGE_KEY = "petEra.pagination.pageSize";

function readStoredPageSizeRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function parseStoredPageSize(raw: string | null): number | null {
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// 同一标签页内写入 localStorage 不会触发 storage 事件，需手动通知订阅方
const pageSizeListeners = new Set<() => void>();
// 内存缓存：避免每次渲染都读 localStorage，也兼容 localStorage 不可用的场景
let cachedPageSize: number | null = null;
let cacheReady = false;

function writeStoredPageSize(next: number) {
  try {
    window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(next));
  } catch {
    // localStorage 不可用时本次选择仅当前会话生效
  }
}

/** 只接受固定候选值；旧偏好不在候选内时回落到默认值 */
function normalizePageSize(value: number | null): number {
  return value !== null && (PAGE_SIZE_OPTIONS as readonly number[]).includes(value)
    ? value
    : DEFAULT_PAGE_SIZE;
}

function getStoredPageSize(): number {
  if (!cacheReady) {
    const raw = readStoredPageSizeRaw();
    const normalized = normalizePageSize(parseStoredPageSize(raw));
    // 旧偏好（如 12 / 30 / 非法值）不在固定候选内时，写回默认值，保证刷新后一致
    if (raw !== null && raw !== String(normalized)) writeStoredPageSize(normalized);
    cachedPageSize = normalized;
    cacheReady = true;
  }
  return cachedPageSize ?? DEFAULT_PAGE_SIZE;
}

function subscribePageSize(onStoreChange: () => void) {
  pageSizeListeners.add(onStoreChange);
  const handleStorage = () => {
    cacheReady = false;
    onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    pageSizeListeners.delete(onStoreChange);
    window.removeEventListener("storage", handleStorage);
  };
}

/**
 * 每页条数偏好 Hook：固定 10 / 20 / 50 / 100，无本地偏好时默认 10 条；
 * 用户切换时写入 localStorage 并通知所有使用方，实现全站统一生效与刷新后保持。
 * 用 useSyncExternalStore 读取外部偏好，避免在 effect 内同步 setState。
 */
export function usePageSize() {
  const pageSize = useSyncExternalStore(
    subscribePageSize,
    getStoredPageSize,
    () => DEFAULT_PAGE_SIZE
  );

  const setPageSize = useCallback((next: number) => {
    cachedPageSize = next;
    cacheReady = true;
    writeStoredPageSize(next);
    pageSizeListeners.forEach((notify) => notify());
  }, []);

  return [pageSize, setPageSize] as const;
}

function getPageItems(current: number, pageCount: number): (number | "ellipsis")[] {
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, i) => i + 1);
  }
  const start = Math.max(2, current - 1);
  const end = Math.min(pageCount - 1, current + 1);
  const items: (number | "ellipsis")[] = [1];
  if (start > 2) items.push("ellipsis");
  for (let p = start; p <= end; p++) items.push(p);
  if (end < pageCount - 1) items.push("ellipsis");
  items.push(pageCount);
  return items;
}

export type PaginationProps = {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  /** 传入后展示「每页 X 条」选择器；切换时会自动触发 onPageChange(1) 回到第一页 */
  onPageSizeChange?: (pageSize: number) => void;
  /** 数量单位，如「位会员」「笔订单」，默认「条」 */
  unit?: string;
  className?: string;
};

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  unit = "条",
  className,
}: PaginationProps) {
  // 即使 0 条也保留总数文案，少量数据时自动隐藏翻页按钮
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  // 骨架层提供的数据区滚动复位能力（表格 / 卡片 / Sheet 内列表通用）
  const resetDataTableScroll = useDataTableScrollReset();

  // 换页后数据区回到第一条；只滚 DataTableBody，不影响外层页面
  const changePage = (next: number) => {
    onPageChange(next);
    resetDataTableScroll?.();
  };

  const handlePageSizeChange = (value: string) => {
    const next = Number(value);
    if (!Number.isFinite(next) || next <= 0 || next === pageSize) return;
    onPageSizeChange?.(next);
    // 每页条数变化后原页码可能越界，统一回到第一页并回到顶部
    changePage(1);
  };

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground",
        className
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="whitespace-nowrap">
          共 {total} {unit}
        </span>
        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <span className="whitespace-nowrap">每页</span>
            <div className="w-20 shrink-0">
              <SelectField
                size="sm"
                aria-label="每页显示条数"
                value={String(pageSize)}
                onValueChange={handlePageSizeChange}
                options={PAGE_SIZE_OPTIONS.map((n) => ({ value: String(n), label: String(n) }))}
              />
            </div>
            <span className="whitespace-nowrap">条</span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="text"
          size="md" iconOnly
          className="h-8 w-8"
          disabled={current <= 1}
          onClick={() => changePage(current - 1)}
          aria-label="上一页"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        {getPageItems(current, pageCount).map((item, idx) =>
          item === "ellipsis" ? (
            <span key={`e-${idx}`} className="px-1 text-muted-foreground">
              …
            </span>
          ) : (
            <Button
              key={item}
              variant="text"
              size="md" iconOnly
              className={cn(
                "h-8 min-w-8 w-auto px-2 text-caption tabular-nums",
                item === current && "bg-secondary text-foreground"
              )}
              onClick={() => changePage(item)}
              aria-current={item === current ? "page" : undefined}
            >
              {item}
            </Button>
          )
        )}
        <Button
          variant="text"
          size="md" iconOnly
          className="h-8 w-8"
          disabled={current >= pageCount}
          onClick={() => changePage(current + 1)}
          aria-label="下一页"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
