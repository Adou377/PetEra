"use client";

import { useCallback, useState, useTransition } from "react";
import Link from "next/link";
import {
  Cake,
  Syringe,
  Home as HomeIcon,
  Boxes,
  CreditCard,
  RefreshCw,
  Check,
  EyeOff,
  ChevronRight,
  ClipboardList,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
  ListPageHeader,
  ListPageShell,
  ListPageToolbar,
} from "@/components/layout/list-page";
import { toast } from "sonner";
import {
  listReminders,
  markReminderDone,
  dismissReminder,
  scanRemindersNow,
} from "@/app/(app)/reminders/actions";
import type {
  ReminderView,
  ReminderType,
  ReminderStatus,
} from "@/app/(app)/reminders/actions";
import { useBackend } from "@/lib/ipc/use-backend";

const TYPE_META: Record<
  ReminderType,
  { label: string; icon: typeof Cake; className: string }
> = {
  BIRTHDAY: {
    label: "会员生日",
    icon: Cake,
    className: "bg-primary-soft text-primary-ink",
  },
  VACCINE: {
    label: "疫苗到期",
    icon: Syringe,
    className: "bg-warning/15 text-warning",
  },
  BOARDING_EXPIRY: {
    label: "寄养到期",
    icon: HomeIcon,
    className: "bg-warning/15 text-warning",
  },
  STOCK_LOW: {
    label: "库存预警",
    icon: Boxes,
    className: "bg-destructive/10 text-destructive",
  },
  MEMBER_EXPIRY: {
    label: "会员到期",
    icon: CreditCard,
    className: "bg-warning/15 text-warning",
  },
  BOARDING_UNSETTLED: {
    label: "寄养待结算",
    icon: ClipboardList,
    className: "bg-destructive/10 text-destructive",
  },
};

const FILTERS: { key: ReminderStatus | "ALL"; label: string }[] = [
  { key: "PENDING", label: "待处理" },
  { key: "DONE", label: "已完成" },
  { key: "DISMISSED", label: "已忽略" },
  { key: "ALL", label: "全部" },
];

// 到期时间的相对描述
function dueLabel(iso: string): string {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const due = new Date(iso);
  due.setHours(0, 0, 0, 0);
  const days = Math.round((due.getTime() - now.getTime()) / 86400000);
  if (days < 0) return `已逾期 ${-days} 天`;
  if (days === 0) return "今天";
  if (days === 1) return "明天";
  return `${days} 天后`;
}

function jumpTarget(r: ReminderView): { href: string; label: string } | null {
  if (r.type === "STOCK_LOW") return { href: "/inventory", label: "查看库存" };
  if (r.type === "BOARDING_EXPIRY") return { href: "/boarding", label: "查看寄养" };
  if (r.type === "BOARDING_UNSETTLED") return { href: "/pos", label: "去收银台" };
  if (r.memberId)
    return { href: `/members?member=${r.memberId}`, label: "查看会员" };
  return null;
}

export function RemindersPage() {
  const [filter, setFilter] = useState<ReminderStatus | "ALL">("PENDING");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const [scanning, startScan] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);

  // 当前筛选列表（服务端分页）
  const { data, reload: reloadList } = useBackend(async () => {
    const r = await listReminders({
      status: filter,
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    // 页码越界（如标记完成后总数变少）自动收敛
    const lastPage = Math.max(1, Math.ceil(r.total / pageSize));
    if (page > lastPage) setPage(lastPage);
    return r;
  }, [filter, page, pageSize]);
  const items = data?.reminders;
  const reload = useCallback(() => {
    reloadList();
  }, [reloadList]);

  const handleScan = () => {
    startScan(async () => {
      const r = await scanRemindersNow();
      if (r.ok) {
        if (r.disabled) toast.info("智能提醒总开关已关闭");
        else if (r.created === 0 && r.resolved === 0) toast.success("没有新的提醒");
        else
          toast.success(
            `扫描完成：新增 ${r.created} 条${r.resolved ? `，自动完成 ${r.resolved} 条` : ""}`
          );
        reload();
      } else toast.error(r.error);
    });
  };

  const handleResolve = async (
    id: string,
    action: (id: string) => Promise<{ ok: boolean; error?: string }>
  ) => {
    setBusyId(id);
    try {
      const r = await action(id);
      if (r.ok) {
        toast.success("已更新");
        reload();
      } else toast.error(r.error ?? "操作失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ListPageShell>
      <ListPageHeader>
        <ListPageToolbar>
          <Tabs
            value={filter}
            onValueChange={(v) => {
              setFilter(v as typeof filter);
              setPage(1);
            }}
          >
            <TabsList stretch="responsive">
              {FILTERS.map((f) => (
                <TabsTrigger key={f.key} value={f.key}>
                  {f.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <Button variant="outline" onClick={handleScan} disabled={scanning}>
            <RefreshCw className={scanning ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            {scanning ? "扫描中…" : "立即扫描"}
          </Button>
        </ListPageToolbar>
      </ListPageHeader>

      <DataTableShell>
        <DataTableBody className="p-3">
          {!items ? (
            <DataTableState>加载中…</DataTableState>
          ) : items.length === 0 ? (
            <DataTableState>
              暂无{FILTERS.find((f) => f.key === filter)?.label}提醒
            </DataTableState>
          ) : (
            <div className="space-y-2">
              {items.map((r) => {
            const meta = TYPE_META[r.type];
            const Icon = meta.icon;
            const jump = jumpTarget(r);
            const pending = r.status === "PENDING";
            return (
              <div
                key={r.id}
                className={`flex items-center gap-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10 ${
                  pending ? "" : "opacity-70"
                }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${meta.className}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-body font-medium">
                      {r.title}
                    </span>
                    <Badge variant="secondary" className="shrink-0 rounded-md text-[11px]">
                      {meta.label}
                    </Badge>
                    {pending && (
                      <span
                        className={`shrink-0 text-caption font-medium ${
                          dueLabel(r.dueAt).startsWith("已逾期")
                            ? "text-destructive"
                            : "text-warning"
                        }`}
                      >
                        {dueLabel(r.dueAt)}
                      </span>
                    )}
                  </div>
                  {r.detail && (
                    <div className="mt-0.5 truncate text-caption text-muted-foreground">
                      {r.detail}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {pending && (
                    <>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={busyId === r.id}
                        onClick={() => handleResolve(r.id, dismissReminder)}
                        title="忽略（不再提示）"
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                        忽略
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={busyId === r.id}
                        onClick={() => handleResolve(r.id, markReminderDone)}
                      >
                        <Check className="h-3.5 w-3.5" />
                        标记完成
                      </Button>
                    </>
                  )}
                  {jump && (
                    <Button variant="ghost" size="xs" nativeButton={false}
                      render={<Link href={jump.href} />}
                      title={jump.label}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            );
              })}
            </div>
          )}
        </DataTableBody>

        <DataTableFooter>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={data?.total ?? 0}
            unit="条提醒"
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </DataTableFooter>
      </DataTableShell>
    </ListPageShell>
  );
}
