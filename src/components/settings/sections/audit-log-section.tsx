"use client";

// 系统设置 → 审计日志子页（仅云端模式显示，本机模式隐藏导航并拦截深链）。
// 查询按当前门店隔离，展示由服务端解析好的操作人、目标与摘要；支持时间范围 / 关键词 / 分页。
import { useEffect, useState } from "react";
import { RefreshCw, ScrollText } from "lucide-react";
import { toast } from "sonner";
import { SettingsCard, SettingsSection } from "@/components/settings/settings-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { useAuth } from "@/providers/auth-provider";
import type { AuditLogListResult, AuditLogView } from "@/lib/contract/audit";

const RANGE_OPTIONS = [
  { value: "1", label: "近24小时" },
  { value: "7", label: "近7天" },
  { value: "30", label: "近30天" },
  { value: "90", label: "近90天" },
] as const;

const KEYWORD_DEBOUNCE_MS = 300;

function formatLogTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type QueryResult = {
  key: string;
  logs: AuditLogView[];
  total: number;
  error: string | null;
};

export function AuditLogSection() {
  const { mode, cloudUser } = useAuth();
  const [result, setResult] = useState<QueryResult | null>(null);
  const [range, setRange] = useState("7");
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const [reloadKey, setReloadKey] = useState(0);

  const requestKey = `${range}|${keyword}|${page}|${pageSize}|${reloadKey}`;
  // 当前展示结果是否对应最新查询条件；不匹配即视为加载中
  const loading = result?.key !== requestKey;
  const logs = result?.logs ?? null;
  const total = result?.total ?? 0;
  const error = loading ? null : result?.error ?? null;

  // 输入防抖：避免逐字触发查询；关键词变化后回到第一页
  useEffect(() => {
    const timer = setTimeout(() => {
      setKeyword(keywordInput.trim());
      setPage(1);
    }, KEYWORD_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [keywordInput]);

  useEffect(() => {
    if (mode !== "CLOUD" || !cloudUser?.storeId) return;
    let alive = true;
    invoke<AuditLogListResult>(Channel.auditLogList, {
      days: Number(range),
      keyword: keyword || undefined,
      skip: (page - 1) * pageSize,
      take: pageSize,
    })
      .then((response) => {
        if (!alive) return;
        setResult({ key: requestKey, logs: response.logs, total: response.total, error: null });
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        const message = reason instanceof Error ? reason.message : "加载审计日志失败";
        toast.error(message);
        setResult({ key: requestKey, logs: [], total: 0, error: message });
      });
    return () => {
      alive = false;
    };
  }, [mode, cloudUser?.storeId, range, keyword, page, pageSize, reloadKey, requestKey]);

  if (mode !== "CLOUD") return null;

  const rangeLabel = RANGE_OPTIONS.find((option) => option.value === range)?.label ?? `近 ${range} 天`;
  const emptyTitle = keyword ? "没有匹配的审计记录" : `${rangeLabel}暂无审计记录`;
  const emptyHint = keyword
    ? "试试更换时间范围或清空关键词。"
    : "成员变更、门店切换、数据导出或删除等操作完成后会在此留痕。";

  return (
    <SettingsSection>
      <SettingsCard
        footer={
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            unit="条记录"
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs
              value={range}
              onValueChange={(value) => {
                setRange(String(value));
                setPage(1);
              }}
            >
              <TabsList aria-label="审计日志时间范围">
                {RANGE_OPTIONS.map((option) => (
                  <TabsTrigger key={option.value} value={option.value}>
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="筛选审计日志"
                placeholder="筛选动作 / 操作人 / 目标…"
                value={keywordInput}
                className="w-56"
                onChange={(event) => setKeywordInput(event.target.value)}
              />
              <Button
                variant="outline"
                size="sm"
                loading={loading}
                loadingLabel="刷新中…"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                刷新
              </Button>
            </div>
          </div>

          {error ? (
            <p role="alert" className="text-caption text-destructive">
              加载审计日志失败：{error}
            </p>
          ) : null}

          <div
            aria-busy={loading}
            className={`transition-opacity duration-180 ${loading && logs !== null ? "opacity-60" : ""}`}
          >
            {logs === null && !error ? (
              <div className="rounded-xl border border-border/60 bg-card p-6 text-caption text-muted-foreground">
                加载中…
              </div>
            ) : null}

            {logs !== null && logs.length === 0 && !error ? (
              <div className="rounded-xl border border-dashed border-border">
                <EmptyState
                  compact
                  icon={<ScrollText className="h-4 w-4" />}
                  title={emptyTitle}
                  hint={emptyHint}
                />
              </div>
            ) : null}

            {logs !== null && logs.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-border/60 bg-background">
                <table className="w-full min-w-[640px] text-left">
                  <thead>
                    <tr className="border-b border-border/60 bg-muted/40">
                      <th scope="col" className="px-4 py-2.5 text-label font-medium text-muted-foreground">
                        时间
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-label font-medium text-muted-foreground">
                        操作人
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-label font-medium text-muted-foreground">
                        操作
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-label font-medium text-muted-foreground">
                        目标
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-label font-medium text-muted-foreground">
                        摘要
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr
                        key={log.id}
                        className="border-b border-border/40 last:border-0 transition-colors hover:bg-secondary/40"
                      >
                        <td className="whitespace-nowrap px-4 py-2.5 text-caption tabular-nums text-muted-foreground">
                          {formatLogTime(log.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-body">{log.actorName}</td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <Badge variant="secondary" className="rounded-md">
                            {log.actionLabel}
                          </Badge>
                        </td>
                        <td
                          className="max-w-[160px] truncate px-4 py-2.5 text-caption text-muted-foreground"
                          title={log.targetLabel ?? undefined}
                        >
                          {log.targetLabel ?? "—"}
                        </td>
                        <td
                          className="max-w-xs truncate px-4 py-2.5 text-caption text-muted-foreground"
                          title={log.summary ?? undefined}
                        >
                          {log.summary ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>

          <p className="text-caption text-muted-foreground">
            仅记录写操作，读操作不记；日志按当前门店隔离，不会展示其他门店的记录。
          </p>
        </div>
      </SettingsCard>
    </SettingsSection>
  );
}
