"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Package, Plus, ToggleLeft, ToggleRight } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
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
import { springDefault } from "@/lib/design/motion";
import { cn } from "@/lib/utils";
import { Th, Td } from "@/components/ui/table";
import {
  listPackageTypes,
  listSoldPackages,
  listRedemptions,
  togglePackageStatus,
} from "@/app/(app)/packages/actions";
import type {
  PackageTypeView,
  SoldPackageView,
  RedemptionListResult,
} from "@/app/(app)/packages/actions";
import { NewPackageDialog } from "./new-package-dialog";

const KIND_LABEL: Record<string, string> = {
  COUNT: "次卡",
  COMBO: "组合",
};

const REDEEM_KIND_LABEL: Record<string, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
};

export function PackagesPage() {
  const [tab, setTab] = useState<"types" | "sold" | "redemptions">("types");
  const [newOpen, setNewOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <ListPageShell>
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as typeof tab)}
        className="flex min-h-0 flex-1 flex-col gap-4"
      >
        <ListPageHeader>
          <ListPageToolbar>
            <TabsList stretch="responsive">
              <TabsTrigger value="types">
                <Package className="h-3.5 w-3.5" />
                套餐类型
              </TabsTrigger>
              <TabsTrigger value="sold">已售套餐</TabsTrigger>
              <TabsTrigger value="redemptions">核销记录</TabsTrigger>
            </TabsList>
            {tab === "types" && (
              <Button size="md" onClick={() => setNewOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                新建套餐
              </Button>
            )}
          </ListPageToolbar>
        </ListPageHeader>

        <TabsContent value="types" className="flex min-h-0 flex-1 flex-col">
          <TypesTab onCreate={() => setNewOpen(true)} reloadKey={reloadKey} />
        </TabsContent>
        <TabsContent value="sold" className="flex min-h-0 flex-1 flex-col">
          <SoldTab />
        </TabsContent>
        <TabsContent value="redemptions" className="flex min-h-0 flex-1 flex-col">
          <RedemptionsTab />
        </TabsContent>
      </Tabs>

      <NewPackageDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={() => {
          setNewOpen(false);
          setReloadKey((k) => k + 1);
        }}
      />
    </ListPageShell>
  );
}

// ============ 套餐类型 Tab ============

function TypesTab({ onCreate, reloadKey }: { onCreate: () => void; reloadKey: number }) {
  const [data, setData] = useState<PackageTypeView[] | null>(null);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const list = await listPackageTypes();
      setData(list);
    });
  }, [startTransition]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const handleToggle = (id: string, status: "ON_SALE" | "OFF_SALE") => {
    startTransition(async () => {
      const r = await togglePackageStatus(id, status);
      if (r.ok) {
        toast.success(status === "ON_SALE" ? "套餐已上架" : "套餐已下架");
        load();
      } else {
        toast.error(r.error);
      }
    });
  };

  if (data === null) {
    return (
      <DataTableShell className="border-0 bg-transparent">
        <DataTableBody className="pb-1">
          <DataTableState>加载中…</DataTableState>
        </DataTableBody>
      </DataTableShell>
    );
  }

  return (
    <DataTableShell className="border-0 bg-transparent">
      <DataTableBody className="pb-1">
        {data.length === 0 ? (
          <DataTableState>
            <div className="mb-1 text-4xl">🎁</div>
            <p>还没有套餐，去创建第一个吧</p>
            <Button size="md" className="mt-2" onClick={onCreate}>
              <Plus className="h-3.5 w-3.5" />
              新建套餐
            </Button>
          </DataTableState>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
            {data.map((t) => (
              <motion.div
                key={t.id}
                layout
                transition={springDefault}
                className={cn(
                  "rounded-2xl border bg-card p-4 shadow-card transition-colors",
                  t.status === "OFF_SALE" ? "border-border/40 opacity-70" : "border-border/60"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-title font-semibold">{t.name}</span>
                      <Badge
                        variant={t.kind === "COUNT" ? "secondary" : "outline"}
                        className="rounded-md"
                      >
                        {KIND_LABEL[t.kind]}
                      </Badge>
                    </div>
                    <div className="tabular mt-1 text-body font-semibold text-primary-ink">
                      ¥{t.price.toFixed(2)}
                      <span className="ml-1.5 text-caption font-normal text-muted-foreground">
                        / {t.validMonths} 个月有效
                      </span>
                    </div>
                  </div>
                  <Button variant="text" size="sm"
                    onClick={() => handleToggle(t.id, t.status === "ON_SALE" ? "OFF_SALE" : "ON_SALE")}
                    className={cn(cn(
                      "flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-caption transition-colors",
                      t.status === "ON_SALE"
                        ? "bg-success/10 text-success hover:bg-success/20"
                        : "bg-secondary text-muted-foreground hover:bg-secondary/70"
                    ), "h-auto")}
                  >
                    {t.status === "ON_SALE" ? (
                      <ToggleRight className="h-3.5 w-3.5" />
                    ) : (
                      <ToggleLeft className="h-3.5 w-3.5" />
                    )}
                    {t.status === "ON_SALE" ? "已上架" : "已下架"}
                  </Button>
                </div>

                <div className="mt-3 space-y-1.5">
                  {t.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between rounded-lg bg-secondary/60 px-2.5 py-1.5"
                    >
                      <span className="text-caption">
                        <span className="mr-1.5 rounded bg-secondary px-1 py-px text-[10px] font-medium text-muted-foreground">
                          {item.kind === "SERVICE" ? "服务" : "商品"}
                        </span>
                        {item.name}
                      </span>
                      <span className="tabular text-caption font-medium">
                        ×{item.quantity}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 border-t border-border/40 pt-2.5 text-caption text-muted-foreground">
                  <span>
                    已售 <span className="tabular font-medium">{t.soldCount}</span> 份
                  </span>
                  <span>
                    已核销{" "}
                    <span className="tabular font-medium">
                      {t.redeemedCount}/{t.totalTimes}
                    </span>{" "}
                    次
                  </span>
                  <span className="tabular font-medium text-foreground">
                    {t.redemptionRate}%
                  </span>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </DataTableBody>
    </DataTableShell>
  );
}

// ============ 已售套餐 Tab ============

function SoldTab() {
  const [data, setData] = useState<SoldPackageView[] | null>(null);

  useEffect(() => {
    listSoldPackages().then(setData).catch(() => setData([]));
  }, []);

  if (data === null) {
    return (
      <DataTableShell>
        <DataTableBody>
          <DataTableState>加载中…</DataTableState>
        </DataTableBody>
      </DataTableShell>
    );
  }

  if (data.length === 0) {
    return (
      <DataTableShell>
        <DataTableBody>
          <DataTableState>
            <div className="mb-1 text-4xl">📦</div>
            <p>还没有售出的套餐，去收银台售卖吧</p>
          </DataTableState>
        </DataTableBody>
      </DataTableShell>
    );
  }

  return (
    <DataTableShell>
      <DataTableBody>
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-border/60">
              <Th>套餐</Th>
              <Th>会员</Th>
              <Th>状态</Th>
              <Th className="text-right">已核销 / 总数</Th>
              <Th className="text-right">购买时间</Th>
              <Th className="text-right">到期时间</Th>
            </tr>
          </thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id} className="border-b border-border/40 last:border-0 hover:bg-secondary/40">
                <Td>
                  <div className="font-medium">{p.packageTypeName}</div>
                </Td>
                <Td>
                  <div>{p.memberName}</div>
                  <div className="text-caption text-muted-foreground">{p.memberPhone}</div>
                </Td>
                <Td>
                  <StatusBadge status={p.status} />
                </Td>
                <Td className="tabular text-right">
                  {/* COMBO 套餐按项目类型分列展示：汇总值会失真
                      （服务用满、洗护没用时汇总说「剩 2 次」，实际服务已 0 次） */}
                  {p.items.length > 1 ? (
                    <div className="space-y-0.5">
                      {p.items.map((it) => (
                        <div key={it.kind} className="text-caption">
                          {it.name}{" "}
                          <span className="font-medium">{it.usedQuantity}</span>
                          <span className="text-muted-foreground">
                            {" "}
                            / {it.totalQuantity}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <span className="font-medium">{p.usedQuantity}</span>
                      <span className="text-muted-foreground"> / {p.totalQuantity}</span>
                    </>
                  )}
                </Td>
                <Td className="tabular text-right text-caption text-muted-foreground">
                  {formatDate(p.purchasedAt)}
                </Td>
                <Td className="tabular text-right text-caption text-muted-foreground">
                  {formatDate(p.expiresAt)}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataTableBody>
    </DataTableShell>
  );
}

function StatusBadge({ status }: { status: "ACTIVE" | "EXPIRED" | "USED_UP" | "CANCELLED" }) {
  const map = {
    ACTIVE: { label: "使用中", cls: "bg-success/10 text-success" },
    EXPIRED: { label: "已过期", cls: "bg-secondary text-muted-foreground" },
    USED_UP: { label: "已用尽", cls: "bg-warning/15 text-warning" },
    CANCELLED: { label: "已取消", cls: "bg-destructive/10 text-destructive" },
  } as const;
  const m = map[status];
  return (
    <Badge className={cn("rounded-md", m.cls)}>{m.label}</Badge>
  );
}

// ============ 核销记录 Tab ============

function RedemptionsTab() {
  const [data, setData] = useState<RedemptionListResult | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();

  useEffect(() => {
    listRedemptions({ skip: (page - 1) * pageSize, take: pageSize })
      .then(setData)
      .catch(() => setData({ redemptions: [], total: 0 }));
  }, [page, pageSize]);

  if (data === null) {
    return (
      <DataTableShell>
        <DataTableBody>
          <DataTableState>加载中…</DataTableState>
        </DataTableBody>
      </DataTableShell>
    );
  }

  if (data.redemptions.length === 0) {
    return (
      <DataTableShell>
        <DataTableBody>
          <DataTableState>
            <div className="mb-1 text-4xl">🪄</div>
            <p>暂无核销记录，套餐将在收银台被自动划扣</p>
          </DataTableState>
        </DataTableBody>
      </DataTableShell>
    );
  }

  return (
    <DataTableShell>
      <DataTableBody>
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-border/60">
              <Th>套餐</Th>
              <Th>会员</Th>
              <Th>项目</Th>
              <Th className="text-right">次数</Th>
              <Th>关联订单</Th>
              <Th className="text-right">时间</Th>
            </tr>
          </thead>
          <tbody>
            {data.redemptions.map((r) => (
              <tr key={r.id} className="border-b border-border/40 last:border-0 hover:bg-secondary/40">
                <Td className="font-medium">{r.packageName}</Td>
                <Td>{r.memberName}</Td>
                <Td>
                  {r.itemKind ? (
                    <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {REDEEM_KIND_LABEL[r.itemKind]}
                    </span>
                  ) : (
                    <span className="text-caption text-muted-foreground">—</span>
                  )}
                </Td>
                <Td className="tabular text-right font-medium">{r.quantity}</Td>
                <Td className="text-caption text-info">{r.orderNo ?? "—"}</Td>
                <Td className="tabular text-right text-caption text-muted-foreground">
                  {formatDate(r.createdAt)}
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
          unit="条核销记录"
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </DataTableFooter>
    </DataTableShell>
  );
}

// ============ 表格辅助 ============


function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}
