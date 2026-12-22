"use client";

import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

// 卡片网格虚拟滚动参数：按最小卡片宽度推导列数（上限 5 列），行高固定。
// 最小宽度取值保证统计行「到期日」完整显示不被截断
const GAP = 16;
const MIN_CARD_WIDTH = 300;
const MAX_COLS = 5;
const MAX_COL_WIDTH = 420;
// 卡片高度（虚拟滚动固定行高）：卡内纵向预算合计 160，尾部余量 3px
export const CARD_HEIGHT = 160;

/**
 * 虚拟化卡片网格：只渲染可视区附近的行，替代分页承载全量会员。
 * - 列数由实测容器宽度推导（ResizeObserver），不依赖视口断点；
 * - 极宽列宽封顶 420px，行内左对齐，富余留白；
 * - 滚动容器由外部传入（DataTableBody），本组件只负责内容布局。
 */
export function VirtualCardGrid({
  count,
  scrollRef,
  renderCard,
  onKeyDownNav,
}: {
  count: number;
  scrollRef: React.RefObject<HTMLElement | null>;
  renderCard: (index: number) => React.ReactNode;
  /** 是否启用方向键在卡片间移动（虚拟滚动下 Tab 到不了屏外卡片） */
  onKeyDownNav?: boolean;
}) {
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = measureRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      setWidth(entries[0]?.contentRect.width ?? 0);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const cols =
    width > 0
      ? Math.min(
          MAX_COLS,
          Math.max(1, Math.floor((width + GAP) / (MIN_CARD_WIDTH + GAP)))
        )
      : 0;
  const colWidth =
    cols > 0 ? Math.min(MAX_COL_WIDTH, (width - GAP * (cols - 1)) / cols) : 0;
  const rowCount = Math.ceil(count / Math.max(cols, 1));

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => CARD_HEIGHT + GAP,
    overscan: 2,
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onKeyDownNav || cols <= 0 || count <= 0) return;
    const current = (e.target as HTMLElement)
      .closest<HTMLElement>("[data-member-index]")
      ?.getAttribute("data-member-index");
    if (current === null || current === undefined) return;
    const from = Number(current);
    if (!Number.isInteger(from)) return;

    let target: number;
    switch (e.key) {
      case "ArrowRight":
        target = from + 1;
        break;
      case "ArrowLeft":
        target = from - 1;
        break;
      case "ArrowDown":
        target = from + cols;
        break;
      case "ArrowUp":
        target = from - cols;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = count - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    const index = Math.min(count - 1, Math.max(0, target));
    const rowIndex = Math.floor(index / cols);
    virtualizer.scrollToIndex(rowIndex, { align: "auto", behavior: "instant" });

    const container = measureRef.current;
    if (!container) return;
    // 下一帧聚焦：虚拟行随滚动提交后再取 DOM；最多重试两帧覆盖异步渲染
    requestAnimationFrame(() => {
      const tryFocus = (attempt: number) => {
        const el = container.querySelector<HTMLElement>(
          `[data-member-index="${index}"]`
        );
        if (el) el.focus();
        else if (attempt < 2) requestAnimationFrame(() => tryFocus(attempt + 1));
      };
      tryFocus(0);
    });
  };

  return (
    <div
      ref={measureRef}
      className="w-full"
      style={{ height: virtualizer.getTotalSize(), position: "relative" }}
      onKeyDown={handleKeyDown}
    >
      {cols > 0 &&
        virtualizer.getVirtualItems().map((row) => {
          const start = row.index * cols;
          const cardsInRow = Math.min(cols, count - start);
          return (
            <div
              key={row.key}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: CARD_HEIGHT,
                transform: `translateY(${row.start}px)`,
                display: "flex",
                justifyContent: "flex-start",
                gap: GAP,
              }}
            >
              {Array.from({ length: cardsInRow }, (_, col) => (
                <div key={start + col} style={{ width: colWidth, height: CARD_HEIGHT }}>
                  {renderCard(start + col)}
                </div>
              ))}
            </div>
          );
        })}
    </div>
  );
}
