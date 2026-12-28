"use client";

// P1-B：批次管理面板——按商品查看批次与效期状态
import { useEffect, useState } from "react";
import { Layers, Search } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/ui/select-field";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import { cn } from "@/lib/utils";
import { listProducts, listBatches } from "@/app/(app)/inventory/actions";
import type { ProductView, BatchView, ExpiryStatus } from "@/app/(app)/inventory/actions";

const expiryLabel: Record<ExpiryStatus, { text: string; cls: string }> = {
  none: { text: "无效期", cls: "bg-secondary text-muted-foreground" },
  normal: { text: "正常", cls: "bg-success/10 text-success" },
  warning: { text: "临期", cls: "bg-warning/10 text-warning" },
  expired: { text: "已过期", cls: "bg-destructive/10 text-destructive" },
};

export function BatchPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [products, setProducts] = useState<ProductView[]>([]);
  const [productId, setProductId] = useState<string>("");
  const [batchResult, setBatchResult] = useState<{
    productId: string;
    rows: BatchView[];
    total: number;
  } | null>(null);
  // P2-12：批次分页
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const prods = await listProducts();
      if (cancelled) return;
      setProducts(prods);
      setProductId(prods[0]?.id ?? "");
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    void listBatches(productId, { skip: (page - 1) * pageSize, take: pageSize }).then(
      (r) => {
        if (!cancelled) setBatchResult({ productId, rows: r.batches, total: r.total });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [productId, page, pageSize]);

  // 当前商品的结果未就绪时视为加载中；切换商品时不会残留上一商品的批次
  const loadingBatches = productId !== "" && batchResult?.productId !== productId;
  const batches = batchResult?.productId === productId ? batchResult.rows : [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader className="border-b border-border/60 px-6 py-4">
          <SheetTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            批次与效期
          </SheetTitle>
        </SheetHeader>
        <div className="space-y-4 p-6">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <SelectField
              value={productId}
              onValueChange={(v) => {
                setProductId(v);
                setPage(1); // 换商品回到第一页，否则可能停在越界页码
              }}
              className="pl-8"
              options={products.map((p) => ({
                value: p.id,
                label: `${p.name}（库存 ${p.stock}）`,
              }))}
            />
          </div>

          {loadingBatches ? (
            <div className="text-caption text-muted-foreground">加载中…</div>
          ) : batches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border py-10 text-center text-caption text-muted-foreground">
              该商品暂无有效批次（历史库存不设批次）
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border/60">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border/60 bg-muted/40">
                    <th className="px-4 py-2 text-label font-medium text-muted-foreground">批次号</th>
                    <th className="px-4 py-2 text-label font-medium text-muted-foreground">规格</th>
                    <th className="px-4 py-2 text-right text-label font-medium text-muted-foreground">余量</th>
                    <th className="px-4 py-2 text-label font-medium text-muted-foreground">生产日期</th>
                    <th className="px-4 py-2 text-label font-medium text-muted-foreground">效期</th>
                    <th className="px-4 py-2 text-label font-medium text-muted-foreground">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => {
                    const s = expiryLabel[b.expiryStatus];
                    return (
                      <tr key={b.id} className="border-b border-border/40 last:border-0 hover:bg-secondary/40">
                        <td className="px-4 py-2.5 font-medium">{b.batchNo}</td>
                        <td className="px-4 py-2.5 text-caption text-muted-foreground">
                          {b.skuName ?? "—"}
                        </td>
                        <td className="tabular px-4 py-2.5 text-right font-semibold">{b.quantity}</td>
                        <td className="tabular px-4 py-2.5 text-caption text-muted-foreground">
                          {b.productionDate ? new Date(b.productionDate).toLocaleDateString("zh-CN") : "—"}
                        </td>
                        <td className="tabular px-4 py-2.5 text-caption">
                          {b.expiryDate ? new Date(b.expiryDate).toLocaleDateString("zh-CN") : "—"}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge className={cn("rounded-md", s.cls)}>{s.text}</Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {/* P2-12：批次分页 */}
          <Pagination
            page={page}
            pageSize={pageSize}
            total={batchResult?.productId === productId ? batchResult.total : 0}
            unit="个"
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}