"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Plus, PackagePlus, PackageMinus, AlertTriangle, History, ClipboardList, Layers, Tags, Download, FolderPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Th, Td } from "@/components/ui/table";
import {
  DataTableBody,
  DataTableShell,
  DataTableState,
  ListPageHeader,
  ListPageShell,
  ListPageToolbar,
} from "@/components/layout/list-page";
import {
  listProducts,
  listProductCategories,
  createProductCategory,
  listStockLogs,
} from "@/app/(app)/inventory/actions";
import type { ProductView, StockLogView, ExpiryStatus } from "@/app/(app)/inventory/actions";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { StockOpDialog } from "./stock-op-dialog";
import { NewProductDialog } from "./new-product-dialog";
import { StocktakePanel } from "./stocktake-panel";
import { BatchPanel } from "./batch-panel";
import { MasterDataDialog } from "./master-data-dialog";
import { inventoryToCsv, downloadCsv, nowStamp } from "@/lib/export-csv";
import { EmptyState } from "@/components/ui/empty-state";

// P1-B：效期状态标签展示
const expiryTag: Record<ExpiryStatus, { text: string; cls: string } | null> = {
  none: null,
  normal: null,
  warning: { text: "临期", cls: "bg-warning/10 text-warning" },
  expired: { text: "已过期", cls: "bg-destructive/10 text-destructive" },
};

// P1-F：效期状态中文（导出用）
const expiryStatusText: Record<ExpiryStatus, string> = {
  none: "无效期",
  normal: "正常",
  warning: "临期",
  expired: "已过期",
};

export function InventoryPage() {
  const [data, setData] = useState<ProductView[] | null>(null);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [category, setCategory] = useState("ALL");
  const [query, setQuery] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [masterOpen, setMasterOpen] = useState(false);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const [prods, cats] = await Promise.all([listProducts(), listProductCategories()]);
      setData(prods);
      setCategories(cats.map((c) => ({ id: c.id, name: c.name })));
    });
  }, []);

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

  const q = query.trim().toLowerCase();
  const filtered = data.filter((p) => {
    if (category !== "ALL" && p.categoryId !== category) return false;
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      (p.brandName ?? "").toLowerCase().includes(q) ||
      p.barcode?.toLowerCase().includes(q) ||
      (p.spec ?? "").toLowerCase().includes(q) ||
      p.skus.some((s) => s.name.toLowerCase().includes(q) || (s.barcode ?? "").toLowerCase().includes(q))
    );
  });

  const warningCount = data.filter((p) => p.stock <= p.warningThreshold && p.warningThreshold > 0).length;

  return (
    <ListPageShell>
      <Tabs value={category} onValueChange={(v) => setCategory(v)} className="min-h-0 flex-1">
        <ListPageHeader>
          <ListPageToolbar>
            <TabsList>
              <TabsTrigger value="ALL">全部</TabsTrigger>
              {categories.map((c) => (
                <TabsTrigger key={c.id} value={c.id}>
                  {c.name}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索名称 / 条码 / 品牌…"
                  className="h-8 w-52 rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/30"
                />
              </div>
            <Button variant="outline" size="md" onClick={() => setStocktakeOpen(true)}>
              <ClipboardList className="h-3.5 w-3.5" />
              盘点
            </Button>
            <Button variant="outline" size="md" onClick={() => setBatchOpen(true)}>
              <Layers className="h-3.5 w-3.5" />
              批次
            </Button>
            <Button variant="outline" size="md" onClick={() => setMasterOpen(true)}>
              <Tags className="h-3.5 w-3.5" />
              品牌/供应商
            </Button>
            <Button
              variant="outline"
              size="md"
              onClick={() => {
                if (!data) return;
                const rows = data.map((p) => ({
                  name: p.name,
                  barcode: p.barcode,
                  stock: p.stock,
                  warningThreshold: p.warningThreshold,
                  batchCount: p.batchCount,
                  expiryDate: p.expiryDate ? p.expiryDate.slice(0, 10) : null,
                  expiryStatus: expiryStatusText[p.expiryStatus],
                }));
                downloadCsv(`库存列表_${nowStamp()}.csv`, inventoryToCsv(rows));
              }}
            >
              <Download className="h-4 w-4" />
              导出库存
            </Button>
            <Button size="md" onClick={() => setCategoryOpen(true)}>
              <FolderPlus className="h-4 w-4" />
              新建分类
            </Button>
            <Button size="md" onClick={() => setNewOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              新建商品
            </Button>
            </div>
          </ListPageToolbar>
        </ListPageHeader>

        <TabsContent value={category} className="mt-4 flex min-h-0 flex-1 flex-col gap-3">
          {warningCount > 0 && (
            <div className="flex shrink-0 items-center gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-caption text-destructive">
              <AlertTriangle className="h-3.5 w-3.5" />
              {warningCount} 件商品低于预警阈值
            </div>
          )}

          {(() => {
            const expiryCount = data.filter((p) => p.expiryStatus === "warning" || p.expiryStatus === "expired").length;
            return expiryCount > 0 ? (
              <div className="flex shrink-0 items-center gap-2 rounded-xl bg-warning/10 px-3 py-2 text-caption text-warning">
                <Layers className="h-3.5 w-3.5" />
                {expiryCount} 件商品存在临期/过期批次，请及时处理
              </div>
            ) : null;
          })()}

          <DataTableShell>
            <DataTableBody>
          {filtered.length === 0 ? (
            <DataTableState>
              <div className="text-4xl">📦</div>
              <p>
                {data.length === 0 ? "还没有商品，去添加第一个吧" : "没有匹配的商品"}
              </p>
              {data.length === 0 && (
                <Button size="md" onClick={() => setNewOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  新建商品
                </Button>
              )}
            </DataTableState>
          ) : (
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border/60">
                    <Th>商品</Th>
                    <Th>分类</Th>
                    <Th className="text-right">零售价</Th>
                    <Th className="text-right">库存</Th>
                    <Th>预警</Th>
                    <Th>状态</Th>
                    <Th className="text-right">操作</Th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => {
                    const low = p.stock <= p.warningThreshold && p.warningThreshold > 0;
                    return (
                      <tr
                        key={p.id}
                        className={cn(
                          "border-b border-border/40 last:border-0 hover:bg-secondary/40",
                          p.status === "OFF_SALE" && "opacity-60"
                        )}
                      >
                        <Td>
                          <div className="font-medium">{p.name}</div>
                          <div className="text-caption text-muted-foreground">
                            {[p.brandName, p.spec].filter(Boolean).join(" · ") || "—"}
                            {p.skus.length > 0 ? ` · ${p.skus.length} 个规格` : ""}
                            {p.barcode ? ` · 条码 ${p.barcode}` : ""}
                          </div>
                        </Td>
                        <Td>
                          <span className="rounded-md bg-secondary px-1.5 py-0.5 text-caption text-muted-foreground">
                            {p.categoryName}
                          </span>
                        </Td>
                        <Td className="tabular text-right font-medium">
                          ¥{p.retailPrice.toFixed(2)}
                        </Td>
                        <Td className="tabular text-right">
                          <div className={cn("font-semibold", low ? "text-destructive" : "")}>
                            {p.stock}
                          </div>
                          {/* P1-B：批次数与效期状态 */}
                          <div className="mt-1 flex items-center justify-end gap-1">
                            {p.batchCount > 0 && (
                              <span className="text-caption text-muted-foreground">
                                {p.batchCount} 批
                              </span>
                            )}
                            {expiryTag[p.expiryStatus] && (
                              <Badge className={cn("rounded-md", expiryTag[p.expiryStatus]!.cls)}>
                                {expiryTag[p.expiryStatus]!.text}
                              </Badge>
                            )}
                          </div>
                        </Td>
                        <Td className="tabular text-caption text-muted-foreground">
                          {p.warningThreshold > 0 ? p.warningThreshold : "—"}
                        </Td>
                        <Td>
                          <Badge
                            className={cn(
                              "rounded-md",
                              p.status === "ON_SALE"
                                ? "bg-success/10 text-success"
                                : "bg-secondary text-muted-foreground"
                            )}
                          >
                            {p.status === "ON_SALE" ? "上架" : "下架"}
                          </Badge>
                        </Td>
                        <Td>
                          <ProductActions product={p} onChanged={load} />
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
          )}
            </DataTableBody>
          </DataTableShell>
        </TabsContent>
      </Tabs>

      <NewProductDialog
        open={newOpen}
        categories={categories}
        onOpenChange={setNewOpen}
        onCreated={() => {
          setNewOpen(false);
          load();
        }}
      />

      <StocktakePanel
        open={stocktakeOpen}
        onOpenChange={setStocktakeOpen}
        onChanged={load}
      />

      <BatchPanel open={batchOpen} onOpenChange={setBatchOpen} />

      <MasterDataDialog
        open={masterOpen}
        onOpenChange={setMasterOpen}
        onChanged={load}
      />

      <PromptDialog
        open={categoryOpen}
        onOpenChange={setCategoryOpen}
        title="新建商品分类"
        label="分类名称"
        placeholder="如：主粮"
        onSubmit={async (name) => {
          const r = await createProductCategory({ name });
          if (r.ok) {
            toast.success("分类已创建");
            load();
          }
          return r;
        }}
      />
    </ListPageShell>
  );
}

function ProductActions({
  product,
  onChanged,
}: {
  product: ProductView;
  onChanged: () => void;
}) {
  const [op, setOp] = useState<"in" | "out" | "wastage" | null>(null);
  const [logs, setLogs] = useState<StockLogView[] | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  // P2-12：流水分页
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsPageSize, setLogsPageSize] = usePageSize();

  const loadLogs = async (page: number, pageSize: number) => {
    const r = await listStockLogs(product.id, {
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    setLogs(r.logs);
    setLogsTotal(r.total);
  };

  return (
    <>
      <div className="flex items-center justify-end gap-1">
        <IconBtn title="入库" onClick={() => setOp("in")}>
          <PackagePlus className="h-3.5 w-3.5 text-success" />
        </IconBtn>
        <IconBtn title="出库" onClick={() => setOp("out")}>
          <PackageMinus className="h-3.5 w-3.5" />
        </IconBtn>
        <IconBtn title="报损" danger onClick={() => setOp("wastage")}>
          <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
        </IconBtn>
        <IconBtn
          title="流水"
          onClick={async () => {
            setLogsOpen(true);
            setLogs(null);
            setLogsPage(1);
            await loadLogs(1, logsPageSize);
          }}
        >
          <History className="h-3.5 w-3.5 text-info" />
        </IconBtn>
      </div>

      <StockOpDialog
        open={op !== null}
        product={product}
        kind={op ?? "in"}
        onOpenChange={(v) => !v && setOp(null)}
        onDone={() => {
          setOp(null);
          onChanged();
        }}
      />

      <Sheet open={logsOpen} onOpenChange={setLogsOpen}>
        <SheetContent size="lg">
          <SheetHeader className="border-b border-border/60 px-6 py-4">
            <SheetTitle>库存流水 · {product.name}</SheetTitle>
          </SheetHeader>
          <div className="space-y-2 p-6">
            {logs === null ? (
              <div className="text-caption text-muted-foreground">加载中…</div>
            ) : logs.length === 0 ? (
              <EmptyState compact title="该商品还没有库存流水" hint="入库、出库、销售或盘点后会在这里留下记录" />
            ) : (
              logs.map((l) => (
                <div
                  key={l.id}
                  className="flex items-center justify-between rounded-xl border border-border/40 bg-card px-3 py-2.5"
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-body font-medium">{logTypeLabel(l.type)}</span>
                      <span
                        className={cn(
                          "tabular text-body font-semibold",
                          l.quantity > 0 ? "text-success" : "text-destructive"
                        )}
                      >
                        {l.quantity > 0 ? `+${l.quantity}` : l.quantity}
                      </span>
                    </div>
                    <div className="text-caption text-muted-foreground">
                      结余 {l.balanceAfter}
                      {l.skuName ? ` · ${l.skuName}` : ""}
                      {l.orderNo ? ` · 订单 ${l.orderNo}` : ""}
                      {l.batchNo ? ` · 批次 ${l.batchNo}` : ""}
                      {l.remark ? ` · ${l.remark}` : ""}
                    </div>
                  </div>
                  <div className="tabular text-caption text-muted-foreground">
                    {new Date(l.createdAt).toLocaleString("zh-CN", {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
          {/* P2-12：流水分页 */}
          <div className="border-t border-border/60 px-6 py-3">
            <Pagination
              page={logsPage}
              pageSize={logsPageSize}
              total={logsTotal}
              unit="条"
              onPageChange={(p) => {
                setLogsPage(p);
                void loadLogs(p, logsPageSize);
              }}
              onPageSizeChange={(size) => {
                setLogsPageSize(size);
                setLogsPage(1);
                void loadLogs(1, size);
              }}
            />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function IconBtn({
  children,
  title,
  onClick,
  danger = false,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <Button variant="outline" size="sm" iconOnly
      danger={danger}
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function logTypeLabel(type: string): string {
  const map: Record<string, string> = {
    PURCHASE_IN: "采购入库",
    SALE_OUT: "销售出库",
    WASTAGE: "报损",
    ADJUST: "盘点调整",
    RETURN_IN: "退货回库",
  };
  return map[type] ?? type;
}

