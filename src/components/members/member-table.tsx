"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertTriangle, PauseCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { getBenefitRibbon } from "./benefit-ribbon";
import { formatMemberDate, formatMoney, moneySizeClass } from "./member-format";
import { LevelBadge, LevelDot } from "./level-badge";
import type { MemberListItem } from "./member-list";

// 行高固定：虚拟滚动按行高精确布局（表头 sticky 由 DataTableBody 提供）
const ROW_HEIGHT = 68;

/** 权益状态徽章映射：仅 getBenefitRibbon 命中的 EXPIRED / SUSPENDED 两态出现 */
const STATUS_BADGE = {
  danger: {
    icon: AlertTriangle,
    className: "border-destructive/25 bg-status-danger-surface text-destructive",
  },
  warning: {
    icon: PauseCircle,
    className: "border-warning/25 bg-status-warning-surface text-warning",
  },
} as const;

/**
 * 虚拟化表格视图：table 结构保留（列宽语义不变），tbody 用上下占位行
 * 撑出虚拟高度，只渲染可视区附近的行，替代分页承载全量会员。
 */
export function MemberTable({
  members,
  scrollRef,
  onOpen,
}: {
  members: MemberListItem[];
  scrollRef: React.RefObject<HTMLElement | null>;
  onOpen: (id: string) => void;
}) {
  const virtualizer = useVirtualizer({
    count: members.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });
  const items = virtualizer.getVirtualItems();
  const padTop = items.length > 0 ? items[0].start : 0;
  const padBottom =
    items.length > 0 ? virtualizer.getTotalSize() - items[items.length - 1].end : 0;

  const handleRowKeyDown = (
    e: React.KeyboardEvent<HTMLTableRowElement>,
    index: number
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen(members[index].id);
      return;
    }
    let target: number;
    switch (e.key) {
      case "ArrowDown":
        target = index + 1;
        break;
      case "ArrowUp":
        target = index - 1;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = members.length - 1;
        break;
      default:
        // ←/→ 留给表格横向滚动，不劫持
        return;
    }
    e.preventDefault();
    const next = Math.min(members.length - 1, Math.max(0, target));
    virtualizer.scrollToIndex(next, { align: "auto", behavior: "instant" });

    const container = scrollRef.current;
    if (!container) return;
    requestAnimationFrame(() => {
      const tryFocus = (attempt: number) => {
        const el = container.querySelector<HTMLElement>(
          `[data-member-index="${next}"]`
        );
        if (el) el.focus();
        else if (attempt < 2) requestAnimationFrame(() => tryFocus(attempt + 1));
      };
      tryFocus(0);
    });
  };

  return (
    <table className="w-full">
      <thead>
        <tr className="border-b border-hairline">
          <th
            scope="col"
            className="h-11 px-5 py-3 text-left text-label font-medium text-muted-foreground"
          >
            会员
          </th>
          <th
            scope="col"
            className="h-11 px-5 py-3 text-left text-label font-medium text-muted-foreground"
          >
            等级
          </th>
          <th
            scope="col"
            className="h-11 px-5 py-3 text-left text-label font-medium text-muted-foreground"
          >
            宠物
          </th>
          <th
            scope="col"
            className="h-11 px-5 py-3 text-right text-label font-medium text-muted-foreground"
          >
            到期日
          </th>
          <th
            scope="col"
            className="h-11 px-5 py-3 text-right text-label font-medium text-muted-foreground"
          >
            累计优惠
          </th>
          <th
            scope="col"
            className="h-11 px-5 py-3 text-right text-label font-medium text-muted-foreground"
          >
            储值余额
          </th>
        </tr>
      </thead>
      <tbody>
        {padTop > 0 && (
          <tr aria-hidden="true" style={{ height: padTop }}>
            <td colSpan={6} className="p-0" />
          </tr>
        )}
        {items.map((row) => {
          const m = members[row.index];
          const ribbon = getBenefitRibbon(m.benefitStatus);
          const statusBadge =
            ribbon && (ribbon.tone === "danger" || ribbon.tone === "warning")
              ? STATUS_BADGE[ribbon.tone]
              : null;
          const StatusIcon = statusBadge?.icon;
          const hasPets = m.petNames.length > 0;
          const petSummary = hasPets ? m.petNames.join("、") : "—";
          const balanceText = formatMoney(m.balance);
          const discountText = formatMoney(m.accumulatedDiscount);
          const expiresText = formatMemberDate(m.memberExpiresAt);
          const reasonId = `${m.id}-benefit-reason`;

          return (
            <tr
              key={m.id}
              data-member-index={row.index}
              tabIndex={0}
              onClick={() => onOpen(m.id)}
              onKeyDown={(e) => handleRowKeyDown(e, row.index)}
              style={{ height: ROW_HEIGHT }}
              aria-label={`${m.name}，${m.levelLabel}${ribbon ? `，${ribbon.label}` : ""}，余额 ${balanceText}，累计优惠 ${discountText}，${m.phone}`}
              aria-keyshortcuts="Enter Space"
              className={cn(
                "group cursor-pointer border-b border-hairline transition-colors duration-150 hover:bg-surface-raised last:border-0 focus-visible:outline-none",
                // 焦点左标挂在首格，不改盒子尺寸；tr 自身是 focus-visible 目标，故用 focus-visible 变体
                // （group-focus-visible 会编译成 .group:focus-visible * 的后代选择器，tr 自身聚焦时不匹配）
                "focus-visible:[&>td:first-child]:shadow-[inset_3px_0_0_var(--ring)]"
              )}
            >
              <td className="px-5 py-3">
                <div className="flex items-center gap-3">
                  <LevelDot family={m.levelFamily} mix={m.levelMix} />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-body text-foreground">
                      {m.name}
                    </div>
                    <div
                      title={m.phone}
                      className="tabular mt-0.5 truncate text-caption text-muted-foreground"
                    >
                      {m.phone}
                    </div>
                  </div>
                </div>
              </td>
              <td className="px-5 py-3">
                <div className="flex items-center gap-2">
                  <LevelBadge
                    level={m.memberLevel}
                    label={m.levelLabel}
                    family={m.levelFamily}
                    craft={m.levelCraft}
                    mix={m.levelMix}
                    total={m.levelTotal}
                    rank={m.levelRank}
                    variant="table"
                  />
                  {ribbon && statusBadge && StatusIcon && (
                    <>
                      <Badge
                        aria-describedby={m.benefitReason ? reasonId : undefined}
                        className={cn(
                          "h-6 shrink-0 gap-1 rounded-md px-2 text-caption font-medium",
                          statusBadge.className
                        )}
                      >
                        <StatusIcon className="h-3 w-3" aria-hidden="true" />
                        {ribbon.label}
                      </Badge>
                      {m.benefitReason && (
                        <span id={reasonId} className="sr-only">
                          {m.benefitReason}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </td>
              <td className="max-w-[180px] px-5 py-3">
                <span
                  className={cn(
                    "block truncate text-label",
                    hasPets ? "text-secondary-foreground" : "text-muted-foreground"
                  )}
                  title={hasPets ? petSummary : undefined}
                >
                  {petSummary}
                </span>
              </td>
              <td
                title={expiresText}
                className="tabular whitespace-nowrap px-5 py-3 text-right text-[13px] font-medium text-muted-foreground"
              >
                {expiresText}
              </td>
              <td
                title={discountText}
                className={cn(
                  "tabular px-5 py-3 text-right font-medium leading-5 text-foreground/85",
                  moneySizeClass(discountText, "discount")
                )}
              >
                {discountText}
              </td>
              <td
                title={balanceText}
                className={cn(
                  "tabular px-5 py-3 text-right font-semibold leading-5 text-foreground",
                  moneySizeClass(balanceText, "balance")
                )}
              >
                {balanceText}
              </td>
            </tr>
          );
        })}
        {padBottom > 0 && (
          <tr aria-hidden="true" style={{ height: padBottom }}>
            <td colSpan={6} className="p-0" />
          </tr>
        )}
      </tbody>
    </table>
  );
}
