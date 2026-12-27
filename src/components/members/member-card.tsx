"use client";

import { AlertTriangle, PauseCircle, PawPrint } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { getBenefitRibbon } from "./benefit-ribbon";
import { formatMemberDate, formatMoney, moneySizeClass } from "./member-format";
import { LevelBadge, LevelBar } from "./level-badge";
import type { MemberListItem } from "./member-list";
import { Button } from "@/components/ui/button";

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
 * 会员卡片 v3.1：固定高度 160（虚拟滚动按行布局）。
 *
 * 纵向预算（全部固定整数、无弹性段、禁止 mt-auto）：
 *   1 边框 + 16 内边距 + 28 抬头 + 11 + 24 徽记带 + 11 + 1 分隔线 + 11
 *   + 42 数据带 + 11 内边距 + 1 边框 = 157，尾部余量 3。
 * 所有固定槽都带 shrink-0（含 1px 分隔线），否则超出部分会被 flex 悄悄压扁。
 */
export function MemberCard({
  member,
  index,
  onOpen,
}: {
  member: MemberListItem;
  index: number;
  onOpen: () => void;
}) {
  const ribbon = getBenefitRibbon(member.benefitStatus);
  const statusBadge =
    ribbon && (ribbon.tone === "danger" || ribbon.tone === "warning")
      ? STATUS_BADGE[ribbon.tone]
      : null;
  const StatusIcon = statusBadge?.icon;
  const hasPets = member.petNames.length > 0;
  const petSummary = hasPets ? member.petNames.join("、") : "未登记宠物";
  const balanceText = formatMoney(member.balance);
  const discountText = formatMoney(member.accumulatedDiscount);
  const expiresText = formatMemberDate(member.memberExpiresAt);
  const reasonId = `${member.id}-benefit-reason`;

  const describedBy = [
    `${member.id}-phone`,
    `${member.id}-pets`,
    `${member.id}-balance`,
    `${member.id}-discount`,
    `${member.id}-expires`,
  ].join(" ");

  return (
    <Button variant="text" size="md" bareContent pressFeedback={false}
      type="button"
      data-member-index={index}
      onClick={onOpen}
      aria-label={`${member.name}，${member.levelLabel}${ribbon ? `，${ribbon.label}` : ""}`}
      aria-describedby={describedBy}
      className={cn(
        "group relative flex h-full w-full flex-col overflow-hidden rounded-card border border-[rgba(58,52,46,0.13)] bg-card px-4 pt-4 pb-[11px] text-left",
        "dark:border-[rgba(245,239,233,0.12)]",
        "shadow-[0_1px_2px_rgba(58,52,46,0.05),0_4px_12px_-8px_rgba(58,52,46,0.20)]",
        "dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),0_6px_16px_-10px_rgba(0,0,0,0.55)]",
        "transition-[border-color,box-shadow] duration-150 ease-out",
        // hover 只改边框与阴影，不改背景色、不做位移（虚拟滚动固定行高内会越界抖动）
        "hover:border-border",
        "hover:shadow-[0_1px_2px_rgba(58,52,46,0.06),var(--shadow-card-hover)]",
        "dark:hover:border-[rgba(245,239,233,0.18)]",
        "dark:hover:shadow-[0_1px_2px_rgba(0,0,0,0.50),var(--shadow-card-hover)]",
        "active:border-border active:shadow-[0_1px_1px_rgba(58,52,46,0.08)]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      )}
    >
      <LevelBar family={member.levelFamily} mix={member.levelMix} />

      {/* 抬头槽：姓名 + 手机号 + 铭牌 */}
      <div className="flex h-7 items-baseline gap-2 shrink-0" data-card-slot="header">
        <span
          className="min-w-0 truncate text-title font-semibold tracking-[-0.01em] text-foreground"
          title={member.name}
        >
          {member.name}
        </span>
        <span
          id={`${member.id}-phone`}
          title={member.phone}
          className="tabular shrink-0 whitespace-nowrap text-[12px] leading-4 text-muted-foreground"
        >
          {member.phone}
        </span>
        <LevelBadge
          level={member.memberLevel}
          label={member.levelLabel}
          family={member.levelFamily}
          craft={member.levelCraft}
          mix={member.levelMix}
          total={member.levelTotal}
          rank={member.levelRank}
          variant="card"
          className="ml-auto shrink-0 self-center"
        />
      </div>

      {/* 徽记带：宠物 + 权益异常标（固定 24px，出现/消失不改变行高） */}
      <div className="mt-[11px] flex h-6 items-center gap-2 shrink-0" data-card-slot="markers">
        <PawPrint
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span
          id={`${member.id}-pets`}
          title={hasPets ? petSummary : undefined}
          className={cn(
            "min-w-0 flex-1 truncate text-[13px] leading-4",
            hasPets ? "text-secondary-foreground" : "text-muted-foreground"
          )}
        >
          {petSummary}
        </span>
        {ribbon && statusBadge && StatusIcon && (
          <>
            <Badge
              aria-describedby={member.benefitReason ? reasonId : undefined}
              className={cn(
                "h-6 shrink-0 gap-1 rounded-md px-2 text-caption font-medium",
                statusBadge.className
              )}
            >
              <StatusIcon className="h-3 w-3" aria-hidden="true" />
              {ribbon.label}
            </Badge>
            {member.benefitReason && (
              <span id={reasonId} className="sr-only">
                {member.benefitReason}
              </span>
            )}
          </>
        )}
      </div>

      {/* 分隔线：卡片唯一的结构锚点，满 alpha、不淡出 */}
      <div className="mt-[11px] h-px shrink-0 bg-border" data-card-slot="divider" aria-hidden="true" />

      {/* 数据带：三组横向数据，列轨道固定（1fr / 90px / 70px），无到期日时列 x 不变 */}
      <div
        className="mt-[11px] grid h-[42px] shrink-0 grid-cols-[minmax(0,1fr)_90px_70px] grid-rows-[16px_24px] items-baseline gap-x-1.5 gap-y-0.5"
        data-card-slot="band"
      >
        <div
          className="justify-self-start min-w-0 shrink-0 text-[12px] font-medium leading-4 tracking-[0.04em] text-muted-foreground"
          data-card-label="balance"
        >
          余额
        </div>
        <div
          className="justify-self-start min-w-0 shrink-0 text-[12px] font-medium leading-4 tracking-[0.04em] text-muted-foreground"
          data-card-label="discount"
        >
          累计优惠
        </div>
        <div
          className="justify-self-start min-w-0 shrink-0 text-[12px] font-medium leading-4 tracking-[0.04em] text-muted-foreground"
          data-card-label="expires"
        >
          到期日
        </div>
        <div
          id={`${member.id}-balance`}
          title={balanceText}
          data-card-field="balance"
          className={cn(
            "tabular justify-self-start min-w-0 whitespace-nowrap font-semibold tracking-[-0.02em] text-foreground",
            moneySizeClass(balanceText, "cardBalance"),
            // leading 必须排在字号类之后：tailwind-merge 的 font-size 组会冲突掉先出现的
            // leading-*（Tailwind v4 语义：改字号即重置行高），顺序反了行高会被打回 1.5
            "leading-[24px]"
          )}
        >
          {balanceText}
        </div>
        <div
          id={`${member.id}-discount`}
          title={discountText}
          data-card-field="discount"
          className={cn(
            "tabular justify-self-start min-w-0 whitespace-nowrap font-medium text-foreground-soft",
            moneySizeClass(discountText, "cardDiscount"),
            "leading-[24px]"
          )}
        >
          {discountText}
        </div>
        <div
          id={`${member.id}-expires`}
          title={expiresText}
          data-card-field="expires"
          className="tabular justify-self-start min-w-0 whitespace-nowrap text-[12px] font-medium leading-[24px] text-foreground-soft"
        >
          {expiresText}
        </div>
      </div>
    </Button>
  );
}
