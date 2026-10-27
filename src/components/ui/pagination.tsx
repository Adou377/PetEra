"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Pagination —— 全站统一分页控件。
 *
 * 左侧展示总数，右侧为上一页 / 页码 / 下一页。页码过多时自动省略中间页。
 * 即使只有一页或 0 条也会渲染（翻页按钮置灰），保证分页控件始终可见。
 * 支持受控用法：由调用方维护 page（从 1 开始）与 pageSize。
 */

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
  /** 数量单位，如「位会员」「笔订单」，默认「条」 */
  unit?: string;
  className?: string;
};

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  unit = "条",
  className,
}: PaginationProps) {
  // 即使 0 条也保留总数文案，少量数据时自动隐藏翻页按钮
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground",
        className
      )}
    >
      <span>
        共 {total} {unit}
      </span>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          disabled={current <= 1}
          onClick={() => onPageChange(current - 1)}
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
              variant="ghost"
              size="icon"
              className={cn(
                "h-8 min-w-8 w-auto px-2 text-caption tabular-nums",
                item === current && "bg-secondary text-foreground"
              )}
              onClick={() => onPageChange(item)}
              aria-current={item === current ? "page" : undefined}
            >
              {item}
            </Button>
          )
        )}
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          disabled={current >= pageCount}
          onClick={() => onPageChange(current + 1)}
          aria-label="下一页"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
