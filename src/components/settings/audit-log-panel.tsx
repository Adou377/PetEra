"use client";

// 审计日志面板：只读查询，操作人/动作筛选 + 服务端分页
import { useCallback, useEffect, useState, useTransition } from "react";
import { AlertTriangle, RefreshCw, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
} from "@/components/layout/list-page";
import { listAuditLogs } from "@/app/(app)/settings/actions";
import type { AuditLogView } from "@/app/(app)/settings/actions";
import { SettingsSection } from "@/components/settings/settings-form";

const RANGE_OPTIONS: { days: number; label: string }[] = [
  { days: 1, label: "近24小时" },
  { days: 7, label: "近7天" },
  { days: 30, label: "近30天" },
  { days: 90, label: "近90天" },
];

const DEFAULT_DAYS = 7;

export function AuditLogPanel() {
  const [logs, setLogs] = useState<AuditLogView[] | null>(null);
  const [total, setTotal] = useState(0);
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [actionKeyword, setActionKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      try {
        const r = await listAuditLogs({
          days,
          keyword: actionKeyword.trim() || undefined,
          skip: (page - 1) * pageSize,
          take: pageSize,
        });
        setError(null);
        setLogs(r.logs);
        setTotal(r.total);
      } catch (e) {
        setError((e as Error).message || "加载审计日志失败");
      }
    });
  }, [days, actionKeyword, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const hasFilter = actionKeyword.trim() !== "" || days !== DEFAULT_DAYS;

  const resetFilters = () => {
    setActionKeyword("");
    setDays(DEFAULT_DAYS);
    setPage(1);
  };

  return (
    <SettingsSection className="max-w-4xl">
      <div className="flex max-h-[60vh] min-h-0 flex-1 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-lg bg-secondary/60 p-0.5">
          {RANGE_OPTIONS.map((option) => (
            <Button
              key={option.days}
              type="button"
              variant={days === option.days ? "default" : "ghost"}
              size="xs"
              aria-pressed={days === option.days}
              onClick={() => {
                setDays(option.days);
                setPage(1);
              }}
            >
              {option.label}
            </Button>
          ))}
        </div>

        <Input
          type="search"
          value={actionKeyword}
          onChange={(event) => {
            setActionKeyword(event.target.value);
            setPage(1);
          }}
          placeholder="筛选操作 / 操作人…"
          aria-label="筛选审计日志"
          className="w-56"
        />

        <Button variant="ghost" size="sm" onClick={resetFilters} disabled={!hasFilter}>
          清空筛选
        </Button>

        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (page !== 1) setPage(1);
            else load();
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          刷新
        </Button>
      </div>

      <DataTableShell>
        <DataTableBody>
          {error ? (
            <DataTableState>
              <AlertTriangle className="h-5 w-5 text-destructive" />
              <div className="text-body font-medium text-foreground">审计日志加载失败</div>
              <p className="max-w-md text-caption leading-relaxed">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setError(null);
                  load();
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重试
              </Button>
            </DataTableState>
          ) : (
            <table className="w-full text-body">
            <thead className="text-caption text-muted-foreground">
              <tr className="border-b border-border/60 bg-muted/40">
                <th className="px-4 py-3 text-left font-medium">时间</th>
                <th className="px-4 py-3 text-left font-medium">操作人</th>
                <th className="px-4 py-3 text-left font-medium">操作</th>
                <th className="px-4 py-3 text-left font-medium">目标</th>
                <th className="px-4 py-3 text-left font-medium">摘要</th>
              </tr>
            </thead>
            <tbody>
              {logs === null ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-caption text-muted-foreground">
                    正在加载审计日志…
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-caption text-muted-foreground">
                    当前筛选范围内没有审计记录。
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr
                    key={log.id}
                    className="border-b border-border/40 last:border-0 hover:bg-secondary/40"
                  >
                    <td className="tabular whitespace-nowrap px-4 py-3 text-caption text-muted-foreground">
                      {new Date(log.createdAt).toLocaleString("zh-CN", {
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{log.userName ?? "系统"}</td>
                    <td className="px-4 py-3">
                      <Badge className="rounded-md bg-primary-soft text-primary">
                        {log.actionLabel}
                      </Badge>
                    </td>
                    <td
                      className="max-w-56 truncate px-4 py-3 text-caption text-muted-foreground"
                      title={log.targetLabel ?? undefined}
                    >
                      {log.targetLabel ?? "—"}
                    </td>
                    <td
                      className="max-w-xs truncate px-4 py-3 text-caption text-muted-foreground"
                      title={log.summary ?? undefined}
                    >
                      {log.summary ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          )}
        </DataTableBody>

        <DataTableFooter>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            unit="条记录"
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </DataTableFooter>
      </DataTableShell>

        <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <ScrollText className="h-3.5 w-3.5" />
          仅记录写操作，读操作不记
        </div>
      </div>
    </SettingsSection>
  );
}
