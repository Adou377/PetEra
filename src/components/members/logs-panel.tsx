"use client";

import { useState } from "react";
import { TrendingUp, TrendingDown } from "lucide-react";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
} from "@/components/layout/list-page";
import type { MemberDetail } from "./member-detail-sheet";
import { cn } from "@/lib/utils";
import { formatCents } from "@/lib/format";
import { EmptyState } from "@/components/ui/empty-state";

// 会员详情内的流水为全量加载后的客户端分页

const balanceTypeLabel: Record<string, string> = {
  RECHARGE: "储值充值",
  CONSUME: "余额消费",
  ORDER_REFUND: "订单退款回补",
  REFUND_CARD: "退卡结算",
};

function BalanceLogList({ member }: { member: MemberDetail }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  if (member.balanceLogs.length === 0) {
    return (
      <DataTableShell>
        <DataTableBody>
          <DataTableState>
            <EmptyState
              compact
              title="还没有余额变动记录"
              hint="会员充值、消费或退款后会在这里留下流水"
            />
          </DataTableState>
        </DataTableBody>
      </DataTableShell>
    );
  }
  const visible = member.balanceLogs.slice((page - 1) * pageSize, page * pageSize);
  return (
    <DataTableShell>
      <DataTableBody className="px-4">
        <div className="divide-y divide-border/50">
          {visible.map((log) => {
            const positive = log.amount > 0;
            return (
              <div key={log.id} className="flex items-center gap-3 py-3">
                <div
                  className={cn(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                    positive ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"
                  )}
                >
                  {positive ? (
                    <TrendingUp className="h-4 w-4" />
                  ) : (
                    <TrendingDown className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-body">
                    {balanceTypeLabel[log.type] ?? log.type}
                  </div>
                  <div className="text-caption text-muted-foreground">
                    {log.giftAmount !== 0 && `赠送金 ${log.giftAmount > 0 ? "+" : "-"}¥${formatCents(Math.abs(log.giftAmount))} · `}
                    余额 ¥{formatCents(log.balanceAfter)}
                    {log.remark ? ` · ${log.remark}` : ""}
                    {` · ${new Date(log.createdAt).toLocaleDateString("zh-CN")}`}
                  </div>
                </div>
                <div
                  className={cn(
                    "tabular text-body font-semibold",
                    positive ? "text-success" : "text-destructive"
                  )}
                >
                  {positive ? "+" : "-"}¥{formatCents(Math.abs(log.amount))}
                </div>
              </div>
            );
          })}
        </div>
      </DataTableBody>

      <DataTableFooter>
        <Pagination
          page={page}
          pageSize={pageSize}
          total={member.balanceLogs.length}
          unit="条余额记录"
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </DataTableFooter>
    </DataTableShell>
  );
}

export function LogsPanel({ member }: { member: MemberDetail }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="shrink-0 text-label text-muted-foreground">余额流水</div>
      <BalanceLogList member={member} />
    </div>
  );
}
