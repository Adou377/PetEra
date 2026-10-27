"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Package, Plus, ToggleLeft, ToggleRight } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Pagination } from "@/components/ui/pagination";
import { toast } from "sonner";
import { springDefault } from "@/lib/design/motion";
import { cn } from "@/lib/utils";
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

  return (
    <div className="space-y-6">
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList stretch="responsive">
          <TabsTrigger value="types">
            <Package className="h-3.5 w-3.5" />
            套餐类型
          </TabsTrigger>
          <TabsTrigger value="sold">已售套餐</TabsTrigger>
          <TabsTrigger value="redemptions">核销记录</TabsTrigger>
        </TabsList>

        <TabsContent value="types" className="mt-4">
          <TypesTab />
        </TabsContent>
        <TabsContent value="sold" className="mt-4">
          <SoldTab />
        </TabsContent>
        <TabsContent value="redemptions" className="mt-4">
          <RedemptionsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ============ 套餐类型 Tab ============

function TypesTab() {
  const [data, setData] = useState<PackageTypeView[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const list = await listPackageTypes();
      setData(list);
    });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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
    return <div className="text-caption text-muted-foreground">加载中…</div>;
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setNewOpen(true)}>
          <Plus className="h-3.5 w-3.5" />
          新建套餐
        </Button>
      </div>

      {data.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-16">
          <div className="text-4xl">🎁</div>
          <p className="mt-3 text-body text-muted-foreground">
            还没有套餐，去创建第一个吧
          </p>
          <Button size="sm" className="mt-4" onClick={() => setNewOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            新建套餐
          </Button>
        </div>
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
                  <div className="tabular mt-1 text-body font-semibold text-primary">
                    ¥{t.price.toFixed(2)}
                    <span className="ml-1.5 text-caption font-normal text-muted-foreground">
                      / {t.validMonths} 个月有效
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => handleToggle(t.id, t.status === "ON_SALE" ? "OFF_SALE" : "ON_SALE")}
                  className={cn(
                    "flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-caption transition-colors",
                    t.status === "ON_SALE"
                      ? "bg-success/10 text-success hover:bg-success/20"
                      : "bg-secondary text-muted-foreground hover:bg-secondary/70"
                  )}
                >
                  {t.status === "ON_SALE" ? (
                    <ToggleRight className="h-3.5 w-3.5" />
                  ) : (
                    <ToggleLeft className="h-3.5 w-3.5" />
                  )}
                  {t.status === "ON_SALE" ? "已上架" : "已下架"}
                </button>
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

              <div className="mt-3 flex items-center justify-between border-t border-border/40 pt-2.5 text-caption text-muted-foreground">
                <span>
                  已售 <span className="tabular font-medium">{t.soldCount}</span> 份
                </span>
                <span>
                  已核销 <span className="tabular font-medium">{t.redeemedCount}</span> 次
                </span>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      <NewPackageDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreated={() => {
          setNewOpen(false);
          load();
        }}
      />
    </div>
  );
}

// ============ 已售套餐 Tab ============

function SoldTab() {
  const [data, setData] = useState<SoldPackageView[] | null>(null);

  useEffect(() => {
    listSoldPackages().then(setData).catch(() => setData([]));
  }, []);

  if (data === null) {
    return <div className="text-caption text-muted-foreground">加载中…</div>;
  }

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-16">
        <div className="text-4xl">📦</div>
        <p className="mt-3 text-body text-muted-foreground">
          还没有售出的套餐，去收银台售卖吧
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-2xl border border-border/60 bg-card">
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
                <span className="font-medium">{p.usedQuantity}</span>
                <span className="text-muted-foreground"> / {p.totalQuantity}</span>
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
    </div>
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

const REDEMPTION_PAGE_SIZE = 20;

function RedemptionsTab() {
  const [data, setData] = useState<RedemptionListResult | null>(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    listRedemptions({ skip: (page - 1) * REDEMPTION_PAGE_SIZE, take: REDEMPTION_PAGE_SIZE })
      .then(setData)
      .catch(() => setData({ redemptions: [], total: 0 }));
  }, [page]);

  if (data === null) {
    return <div className="text-caption text-muted-foreground">加载中…</div>;
  }

  if (data.redemptions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-16">
        <div className="text-4xl">🪄</div>
        <p className="mt-3 text-body text-muted-foreground">
          暂无核销记录，套餐将在收银台被自动划扣
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border border-border/60 bg-card">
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
      </div>

      <Pagination
        page={page}
        pageSize={REDEMPTION_PAGE_SIZE}
        total={data.total}
        unit="条核销记录"
        onPageChange={setPage}
      />
    </div>
  );
}

// ============ 表格辅助 ============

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

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}
