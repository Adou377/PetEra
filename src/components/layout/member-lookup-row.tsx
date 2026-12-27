"use client";

import { Home } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { MemberLookupItem } from "@/lib/contract/member-lookup";
import { Button } from "@/components/ui/button";

export function maskPhone(phone: string): string {
  if (phone.length >= 7) return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
  return phone;
}

export type LookupActionButton = {
  key: string;
  label: string;
  onRun: () => void;
  primary?: boolean;
};

/**
 * 会员查档结果行：顶栏查档面板与收银台换人路径（同一面板）共用，
 * 保证信息层级、脱敏口径与状态标签一致（FR-04）。
 */
export function MemberLookupRow({
  member,
  active = false,
  actions,
  activeActionKey,
  onMouseEnter,
  className,
}: {
  member: MemberLookupItem;
  active?: boolean;
  actions?: LookupActionButton[];
  /** 当前键盘选中的动作 key（Tab 切换、Enter 执行的对象），高亮跟随它 */
  activeActionKey?: string;
  onMouseEnter?: () => void;
  className?: string;
}) {
  return (
    <div
      onMouseEnter={onMouseEnter}
      className={cn(
        "rounded-lg px-3 py-2 transition-colors",
        active ? "bg-primary/10" : "hover:bg-secondary/60",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-body font-medium text-foreground">
          {member.name}
        </span>
        {member.petNames.length > 0 && (
          <span className="truncate text-caption text-muted-foreground">
            {member.petNames.join("、")}
          </span>
        )}
        {member.checkedInBoardingCount > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-success/15 px-1.5 py-0.5 text-[11px] text-success">
            <Home className="h-3 w-3" aria-hidden="true" />
            在住寄养 {member.checkedInBoardingCount}
          </span>
        )}
      </div>

      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-muted-foreground">
        <span className="tabular">{maskPhone(member.phone)}</span>
        <span aria-hidden="true">·</span>
        <Badge variant="secondary" className="rounded px-1.5 py-0 text-[11px]">
          {member.levelLabel}
        </Badge>
        <span className="tabular">
          余额 ¥{member.balance.toFixed(2)}
          {member.giftBalance > 0 && `（含赠送 ¥${member.giftBalance.toFixed(2)}）`}
        </span>
        {member.benefitStatus !== "ACTIVE" && (
          <span className="text-warning">无折扣</span>
        )}
      </div>

      {member.benefitStatus !== "ACTIVE" && member.benefitReason && (
        <div className="mt-0.5 text-[11px] text-warning">{member.benefitReason}</div>
      )}

      {actions && actions.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {actions.map((a) => {
            const isActive = a.key === activeActionKey;
            return (
              <Button variant="text" size="sm" bareContent
                key={a.key}
                type="button"
                data-active={isActive ? "true" : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  a.onRun();
                }}
                className={cn(
                  // transition-all：激活态切换（颜色 + 追加回车标识引起的宽度变化）都要有过渡
                  "rounded-md border px-2 py-1 text-[11px] transition-all outline-none",
                  isActive
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-foreground hover:bg-secondary"
                )}
              >
                {a.label}
                {isActive && (
                  <span aria-hidden="true" className="ml-1 opacity-80">
                    ↵
                  </span>
                )}
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );
}
