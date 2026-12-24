"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LogOut, Link2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import { cn } from "@/lib/utils";
import { Th, Td } from "@/components/ui/table";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
  ListPageShell,
} from "@/components/layout/list-page";
import {
  listBoardings,
} from "@/app/(app)/boarding/actions";
import type { BoardingView, BoardingListResult } from "@/app/(app)/boarding/actions";
import { CheckOutDialog } from "./check-out-dialog";

export function RecordsTab({
  highlight = null,
  onHighlightHandled,
}: {
  // 从在住详情抽屉跳转过来时传入；token 递增以便同一条记录可重复触发定位
  highlight?: { boardingId: string; token: number } | null;
  onHighlightHandled?: (found: boolean) => void;
}) {
  const [data, setData] = useState<BoardingListResult | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const [checkOut, setCheckOut] = useState<BoardingView | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const highlightId = highlight?.boardingId ?? null;
  const highlightToken = highlight?.token ?? null;

  const load = useCallback(() => {
    listBoardings({ skip: (page - 1) * pageSize, take: pageSize })
      .then(setData)
      .catch(() => setData({ boardings: [], total: 0, locatedPage: null }));
  }, [page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  // 跨页定位：按当前 pageSize 与排序算出目标行所在页
  useEffect(() => {
    if (!highlightId || highlightToken === null) return;
    let cancelled = false;
    listBoardings({ locateBoardingId: highlightId, take: pageSize })
      .then((r) => {
        if (cancelled) return;
        if (r.locatedPage == null) {
          toast.error("未找到该寄养记录");
          onHighlightHandled?.(false);
          return;
        }
        setHighlightedId(highlightId);
        setPage(r.locatedPage);
        onHighlightHandled?.(true);
      })
      .catch(() => {
        if (!cancelled) toast.error("定位寄养记录失败");
      });
    return () => {
      cancelled = true;
    };
  }, [highlightId, highlightToken, pageSize, onHighlightHandled]);

  // 目标行渲染后滚动入视区，并在 2.5s 后淡出高亮
  useEffect(() => {
    if (!highlightedId || !data?.boardings.some((b) => b.id === highlightedId)) return;
    let raf = 0;
    raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        rowRefs.current[highlightedId]?.scrollIntoView({ block: "nearest" });
      });
    });
    const timer = setTimeout(() => setHighlightedId(null), 2500);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [highlightedId, data]);

  if (data === null) {
    return (
      <ListPageShell>
        <DataTableShell>
          <DataTableBody>
            <DataTableState>加载中…</DataTableState>
          </DataTableBody>
        </DataTableShell>
      </ListPageShell>
    );
  }

  if (data.boardings.length === 0) {
    return (
      <ListPageShell>
        <DataTableShell>
          <DataTableBody>
            <DataTableState>
              <div className="text-4xl">🛏️</div>
              <p>还没有寄养记录，在笼位看板登记入住吧</p>
            </DataTableState>
          </DataTableBody>
        </DataTableShell>
      </ListPageShell>
    );
  }

  return (
    <>
      <ListPageShell>
        <DataTableShell>
          <DataTableBody>
            <table className="w-full text-left">
          <thead>
            <tr className="border-b border-border/60">
              <Th>寄养单号</Th>
              <Th>宠物 / 会员</Th>
              <Th>笼位</Th>
              <Th>入住 - 离店</Th>
              <Th className="text-right">费用</Th>
              <Th>状态</Th>
              <Th className="text-right">操作</Th>
            </tr>
          </thead>
          <tbody>
            {data.boardings.map((b) => {
              const isHighlighted = b.id === highlightedId;
              return (
                <tr
                  key={b.id}
                  ref={(el) => {
                    rowRefs.current[b.id] = el;
                  }}
                  aria-current={isHighlighted ? "true" : undefined}
                  className={cn(
                    "border-b border-border/40 last:border-0 hover:bg-secondary/40",
                    isHighlighted && "bg-primary-soft border-l-2 border-l-primary"
                  )}
                >
                <Td>
                  <div className="tabular font-medium">{b.boardingNo}</div>
                  {b.orderNo && (
                    <div className="flex items-center gap-1 text-caption text-info">
                      <Link2 className="h-3 w-3" />
                      {b.orderNo}
                    </div>
                  )}
                </Td>
                <Td>
                  <div className="font-medium">{b.petName}</div>
                  <div className="text-caption text-muted-foreground">
                    {b.memberName} · {b.memberPhone}
                  </div>
                </Td>
                <Td className="tabular">{b.cageCode}</Td>
                <Td>
                  <div className="tabular text-caption">
                    {formatDateTime(b.checkInAt)} → {b.actualCheckOutAt ? formatDateTime(b.actualCheckOutAt) : formatDateTime(b.expectedCheckOutAt)}
                  </div>
                  <div className="tabular text-caption text-muted-foreground">
                    每天 ¥{b.dailyRate.toFixed(2)}
                    {b.deposit > 0 && ` · 押金 ¥${b.deposit.toFixed(2)}`}
                  </div>
                </Td>
                <Td className="tabular text-right">
                  {b.totalFee == null ? (
                    <span className="text-caption text-muted-foreground">—</span>
                  ) : (
                    <>
                      <span className="font-medium">¥{b.totalFee.toFixed(2)}</span>
                      {b.discountAmount > 0 && (
                        <div className="text-caption text-muted-foreground">含优惠 ¥{b.discountAmount.toFixed(2)}</div>
                      )}
                    </>
                  )}
                </Td>
                <Td>
                  <StatusBadge status={b.status} />
                </Td>
                <Td className="text-right">
                  {b.status === "CHECKED_IN" ? (
                    <Button size="sm" variant="outline" onClick={() => setCheckOut(b)}>
                      <LogOut className="h-3.5 w-3.5" />
                      离店登记
                    </Button>
                  ) : (
                    <span className="text-caption text-muted-foreground">已归档</span>
                  )}
                </Td>
                </tr>
              );
            })}
          </tbody>
            </table>
          </DataTableBody>

          <DataTableFooter>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={data.total}
              unit="条寄养记录"
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </DataTableFooter>
        </DataTableShell>
      </ListPageShell>

      {checkOut && (
        <CheckOutDialog
          boarding={checkOut}
          open={!!checkOut}
          onOpenChange={(v) => {
            if (!v) setCheckOut(null);
          }}
          onDone={() => {
            setCheckOut(null);
            load();
          }}
        />
      )}
    </>
  );
}

function StatusBadge({ status }: { status: "CHECKED_IN" | "CHECKED_OUT" }) {
  const map = {
    CHECKED_IN: { label: "在住", cls: "bg-success/10 text-success" },
    CHECKED_OUT: { label: "已离店", cls: "bg-secondary text-muted-foreground" },
  } as const;
  const m = map[status];
  return <Badge className={cn("rounded-md", m.cls)}>{m.label}</Badge>;
}


function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
