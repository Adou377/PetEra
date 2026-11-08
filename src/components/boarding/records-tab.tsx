"use client";

import { useCallback, useEffect, useState } from "react";
import { LogOut, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import { cn } from "@/lib/utils";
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

export function RecordsTab() {
  const [data, setData] = useState<BoardingListResult | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const [checkOut, setCheckOut] = useState<BoardingView | null>(null);

  const load = useCallback(() => {
    listBoardings({ skip: (page - 1) * pageSize, take: pageSize })
      .then(setData)
      .catch(() => setData({ boardings: [], total: 0 }));
  }, [page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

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
            {data.boardings.map((b) => (
              <tr key={b.id} className="border-b border-border/40 last:border-0 hover:bg-secondary/40">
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
                      离店结算
                    </Button>
                  ) : (
                    <span className="text-caption text-muted-foreground">已归档</span>
                  )}
                </Td>
              </tr>
            ))}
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

function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th className={cn("px-4 py-2.5 text-label font-medium text-muted-foreground", className)}>
      {children}
    </th>
  );
}

function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("px-4 py-3 text-body", className)}>{children}</td>;
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
