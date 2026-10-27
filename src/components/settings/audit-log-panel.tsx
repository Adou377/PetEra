"use client";

// P1-E：审计日志面板（操作人/动作筛选，服务端分页）
import { useCallback, useEffect, useState, useTransition } from "react";
import { RefreshCw, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Pagination } from "@/components/ui/pagination";
import { toast } from "sonner";
import { listAuditLogs } from "@/app/(app)/settings/actions";
import type { AuditLogView } from "@/app/(app)/settings/actions";

const RANGE_OPTIONS: { days: number; label: string }[] = [
  { days: 1, label: "近24小时" },
  { days: 7, label: "近7天" },
  { days: 30, label: "近30天" },
  { days: 90, label: "近90天" },
];

const PAGE_SIZE = 20;

export function AuditLogPanel() {
  const [logs, setLogs] = useState<AuditLogView[] | null>(null);
  const [total, setTotal] = useState(0);
  const [days, setDays] = useState(7);
  const [actionKeyword, setActionKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      try {
        const r = await listAuditLogs({
          days,
          keyword: actionKeyword.trim() || undefined,
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
        });
        setLogs(r.logs);
        setTotal(r.total);
      } catch (e) {
        toast.error((e as Error).message || "加载审计日志失败");
      }
    });
  }, [days, actionKeyword, page]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="max-w-4xl space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-card p-0.5">
          {RANGE_OPTIONS.map((o) => (
            <button
              key={o.days}
              type="button"
              onClick={() => {
                setDays(o.days);
                setPage(1);
              }}
              className={`rounded-md px-2.5 py-1 text-caption transition-colors ${
                days === o.days ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={actionKeyword}
          onChange={(e) => {
            setActionKeyword(e.target.value);
            setPage(1);
          }}
          placeholder="筛选操作 / 操作人…"
          className="h-8 w-52 rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/30"
        />
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (page !== 1) setPage(1);
            else void load();
          }}
        >
          <RefreshCw className="h-4 w-4" />
          刷新
        </Button>
      </div>

      {logs === null ? (
        <div className="text-caption text-muted-foreground">加载中…</div>
      ) : logs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border py-16 text-center text-body text-muted-foreground">
          暂无审计记录
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-border/60 bg-muted/40">
                <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">时间</th>
                <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">操作人</th>
                <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">操作</th>
                <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">目标</th>
                <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">摘要</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="border-b border-border/40 last:border-0 hover:bg-secondary/40">
                  <td className="tabular whitespace-nowrap px-4 py-2.5 text-caption text-muted-foreground">
                    {new Date(l.createdAt).toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="px-4 py-2.5 text-body">{l.userName ?? "系统"}</td>
                  <td className="px-4 py-2.5">
                    <Badge className="rounded-md bg-primary-soft text-primary">{l.actionLabel}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-caption text-muted-foreground" title={l.targetLabel ?? undefined}>
                    {l.targetLabel ?? "—"}
                  </td>
                  <td
                    className="max-w-xs truncate px-4 py-2.5 text-caption text-muted-foreground"
                    title={l.summary ?? undefined}
                  >
                    {l.summary ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        unit="条记录"
        onPageChange={setPage}
      />

      <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
        <ScrollText className="h-3.5 w-3.5" />
        仅记录写操作，读操作不记
      </div>
    </div>
  );
}
