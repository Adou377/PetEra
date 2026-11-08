"use client";

import { CornerRibbon, type CornerRibbonTone } from "@/components/ui/corner-ribbon";
import type { MemberBenefitStatus } from "@/lib/contract/members";

// 多个状态并存时按优先级只展示最需要提示的一个
const RIBBON_PRIORITY: MemberBenefitStatus[] = [
  "EXPIRED",
  "SUSPENDED",
  "ACTIVE",
  "NOT_MEMBER",
];

const RIBBON_BY_STATUS: Partial<
  Record<MemberBenefitStatus, { label: string; tone: CornerRibbonTone }>
> = {
  EXPIRED: { label: "会员已到期", tone: "danger" },
  SUSPENDED: { label: "权益暂停", tone: "warning" },
};

export function getBenefitRibbon(
  statuses: MemberBenefitStatus | MemberBenefitStatus[]
) {
  const list = Array.isArray(statuses) ? statuses : [statuses];
  for (const status of RIBBON_PRIORITY) {
    if (list.includes(status) && RIBBON_BY_STATUS[status]) {
      return RIBBON_BY_STATUS[status]!;
    }
  }
  return null;
}

export function BenefitRibbon({
  status,
  className,
}: {
  status: MemberBenefitStatus | MemberBenefitStatus[];
  className?: string;
}) {
  const ribbon = getBenefitRibbon(status);
  if (!ribbon) return null;
  return <CornerRibbon label={ribbon.label} tone={ribbon.tone} className={className} />;
}
