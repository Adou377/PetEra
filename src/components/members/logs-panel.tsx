"use client";

import { useState } from "react";
import { TrendingUp, TrendingDown, Sparkles } from "lucide-react";
import { Pagination } from "@/components/ui/pagination";
import type { MemberDetail } from "./member-detail-sheet";
import { cn } from "@/lib/utils";

// 会员详情内的流水为全量加载后的客户端分页
const PAGE_SIZE = 10;

const growthSourceLabel: Record<string, string> = {
  STORAGE: "储值",
  ORDER: "消费",
  BOARDING: "寄养",
  PACKAGE: "套餐",
  REFUND: "退款",
};

const pointsTypeLabel: Record<string, string> = {
  EARN: "获得",
  SPEND: "兑换",
  EXPIRE: "过期",
  REFUND: "扣回",
};

const pointsTypeColor: Record<string, string> = {
  EARN: "text-success",
  SPEND: "text-muted-foreground",
  EXPIRE: "text-warning",
  REFUND: "text-destructive",
};

function GrowthLogList({ member }: { member: MemberDetail }) {
  const [page, setPage] = useState(1);
  if (member.growthLogs.length === 0) {
    return (
      <div className="py-6 text-center text-caption text-muted-foreground">
        暂无成长值变动记录
      </div>
    );
  }
  const visible = member.growthLogs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <>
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
                {growthSourceLabel[log.source] ?? log.source}
              </div>
              <div className="text-caption text-muted-foreground">
                {log.remark ?? ""}
                {log.createdAt
                  ? ` · ${new Date(log.createdAt).toLocaleDateString("zh-CN")}`
                  : ""}
              </div>
            </div>
            <div
              className={cn(
                "tabular text-body font-semibold",
                positive ? "text-success" : "text-destructive"
              )}
            >
              {positive ? "+" : "-"}
              {Math.abs(log.amount).toLocaleString()}
            </div>
          </div>
        );
      })}
      </div>
      <Pagination
        className="py-2"
        page={page}
        pageSize={PAGE_SIZE}
        total={member.growthLogs.length}
        unit="条成长值记录"
        onPageChange={setPage}
      />
    </>
  );
}

function PointsLogList({ member }: { member: MemberDetail }) {
  const [page, setPage] = useState(1);
  if (member.pointsLogs.length === 0) {
    return (
      <div className="py-6 text-center text-caption text-muted-foreground">
        暂无积分变动记录
      </div>
    );
  }
  const visible = member.pointsLogs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <>
      <div className="divide-y divide-border/50">
      {visible.map((log) => {
        const positive = log.amount > 0;
        return (
          <div key={log.id} className="flex items-center gap-3 py-3">
            <div
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                positive ? "bg-info/10 text-info" : "bg-secondary text-muted-foreground"
              )}
            >
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-body">{pointsTypeLabel[log.type] ?? log.type}</div>
              <div className="text-caption text-muted-foreground">
                {log.remark ?? ""}
                {log.createdAt
                  ? ` · ${new Date(log.createdAt).toLocaleDateString("zh-CN")}`
                  : ""}
              </div>
            </div>
            <div
              className={cn(
                "tabular text-body font-semibold",
                positive ? "text-success" : pointsTypeColor[log.type] ?? "text-muted-foreground"
              )}
            >
              {positive ? "+" : "-"}
              {Math.abs(log.amount).toLocaleString()}
            </div>
          </div>
        );
      })}
      </div>
      <Pagination
        className="py-2"
        page={page}
        pageSize={PAGE_SIZE}
        total={member.pointsLogs.length}
        unit="条积分记录"
        onPageChange={setPage}
      />
    </>
  );
}

export function LogsPanel({ member }: { member: MemberDetail }) {
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1 text-label text-muted-foreground">成长值流水</div>
        <div className="rounded-xl border border-border/60 bg-card px-4">
          <GrowthLogList member={member} />
        </div>
      </div>
      <div>
        <div className="mb-1 text-label text-muted-foreground">积分流水</div>
        <div className="rounded-xl border border-border/60 bg-card px-4">
          <PointsLogList member={member} />
        </div>
      </div>
    </div>
  );
}
