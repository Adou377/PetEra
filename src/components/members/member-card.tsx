"use client";

import { PawPrint } from "lucide-react";
import { cn } from "@/lib/utils";
import { getBenefitRibbon } from "./benefit-ribbon";
import { formatMemberDate, formatMoney, moneySizeClass } from "./member-format";
import { LevelBadge, levelCardStyle } from "./level-badge";
import type { MemberListItem } from "./member-list";
import { Button } from "@/components/ui/button";

/**
 * 会员卡片 v4（五档暖金材质卡面，全信息）。
 *
 * 固定高度 160（虚拟滚动按行布局）：
 *   2 边框 + 16 上内边距 + 28 抬头 + 11 + 24 徽记带 + 11 + 1 分隔线 + 11
 *   + 42 数据带 + 11 下内边距 = 157，尾部余量 3。
 * 卡面材质与印记写在 globals.css 的 .lv-member-card / .lv-card-1..5，
 * 仅消费 family / craft / mix，不在渲染层重算；hover 只改边框与阴影，不做位移。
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
  const hasPets = member.petNames.length > 0;
  const petSummary = hasPets ? member.petNames.join("、") : "未登记宠物";
  const balanceText = formatMoney(member.balance);
  const discountText = formatMoney(member.accumulatedDiscount);
  const expiresText = formatMemberDate(member.memberExpiresAt);
  const reasonId = `${member.id}-benefit-reason`;
  const fam = Math.min(5, Math.max(1, Math.round(member.levelFamily)));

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
        "lv-member-card",
        `lv-card-${fam}`,
        "group relative flex h-full w-full flex-col px-4 pt-4 pb-[11px] text-left",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      )}
      style={levelCardStyle(member.levelFamily, member.levelMix)}
    >
      {/* 顶条 = 原 LevelBar，绝对定位不占布局 */}
      <span className="lv-card-topbar" aria-hidden="true" />

      {/* 抬头槽：姓名 + 手机号 + 铭牌 */}
      <div className="flex h-7 items-baseline gap-2 shrink-0" data-card-slot="header">
        <span
          className="lv-card-name min-w-0 truncate text-title font-semibold tracking-[-0.01em]"
          title={member.name}
        >
          {member.name}
        </span>
        <span
          id={`${member.id}-phone`}
          title={member.phone}
          className="lv-card-muted tabular shrink-0 whitespace-nowrap text-[12px] leading-4"
        >
          {member.phone}
        </span>
        <LevelBadge
          level={member.memberLevel}
          label={member.levelLabel}
          family={member.levelFamily}
          craft={member.levelCraft}
          mix={member.levelMix}
          variant="card"
          className="ml-auto shrink-0 self-center"
        />
      </div>

      {/* 徽记带：宠物 + 权益异常标（固定 24px，出现/消失不改变行高） */}
      <div className="mt-[11px] flex h-6 items-center gap-2 shrink-0" data-card-slot="markers">
        <PawPrint
          className="lv-card-muted h-3.5 w-3.5 shrink-0"
          aria-hidden="true"
        />
        <span
          id={`${member.id}-pets`}
          title={hasPets ? petSummary : undefined}
          className={cn(
            "min-w-0 flex-1 truncate text-[13px] leading-4",
            hasPets ? "lv-card-sub" : "lv-card-muted"
          )}
        >
          {petSummary}
        </span>
        {ribbon && (
          <>
            <span
              className={cn(
                "lv-status",
                ribbon.tone === "warning" && "lv-status--warning"
              )}
              aria-describedby={member.benefitReason ? reasonId : undefined}
            >
              {ribbon.label}
            </span>
            {member.benefitReason && (
              <span id={reasonId} className="sr-only">
                {member.benefitReason}
              </span>
            )}
          </>
        )}
      </div>

      {/* 分隔线：卡片唯一的结构锚点，4 档为双线 */}
      <div className="lv-card-divider" data-card-slot="divider" aria-hidden="true" />

      {/* 数据带：三组横向数据，列轨道固定（1fr / 90px / 70px），无到期日时列 x 不变 */}
      <div
        className="mt-[11px] grid h-[42px] shrink-0 grid-cols-[minmax(0,1fr)_90px_70px] grid-rows-[16px_24px] items-baseline gap-x-1.5 gap-y-0.5"
        data-card-slot="band"
      >
        <div
          className="lv-card-muted justify-self-start min-w-0 shrink-0 text-[12px] font-medium leading-4 tracking-[0.04em]"
          data-card-label="balance"
        >
          余额
        </div>
        <div
          className="lv-card-muted justify-self-start min-w-0 shrink-0 text-[12px] font-medium leading-4 tracking-[0.04em]"
          data-card-label="discount"
        >
          累计优惠
        </div>
        <div
          className="lv-card-muted justify-self-start min-w-0 shrink-0 text-[12px] font-medium leading-4 tracking-[0.04em]"
          data-card-label="expires"
        >
          到期日
        </div>
        <div
          id={`${member.id}-balance`}
          title={balanceText}
          data-card-field="balance"
          className={cn(
            "lv-card-name tabular justify-self-start min-w-0 whitespace-nowrap font-semibold tracking-[-0.02em]",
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
            "lv-card-sub tabular justify-self-start min-w-0 whitespace-nowrap font-medium",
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
          className="lv-card-sub tabular justify-self-start min-w-0 whitespace-nowrap text-[12px] font-medium leading-[24px]"
        >
          {expiresText}
        </div>
      </div>
    </Button>
  );
}
