"use client";

// P1-B：盘点管理面板——盘点单列表 + 详情（差异编辑 / CSV 导入 / 确认 / 取消）
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { ClipboardList, Plus, FileUp, CheckCircle2, XCircle, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
} from "@/components/layout/list-page";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  listStocktakes,
  createStocktake,
  getStocktakeDetail,
  updateStocktakeItem,
  importStocktakeItems,
  confirmStocktake,
  cancelStocktake,
} from "@/app/(app)/inventory/actions";
import type { StocktakeView, StocktakeDetail, StocktakeDetailItem } from "@/app/(app)/inventory/actions";

const statusBadge: Record<string, { text: string; cls: string }> = {
  DRAFT: { text: "草稿", cls: "bg-secondary text-muted-foreground" },
  CONFIRMED: { text: "已确认", cls: "bg-success/10 text-success" },
  CANCELLED: { text: "已取消", cls: "bg-muted text-muted-foreground" },
};

export function StocktakePanel({
  open,
  onOpenChange,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const [list, setList] = useState<StocktakeView[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const [detail, setDetail] = useState<StocktakeDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // 取消盘点单的二次确认
  const [cancelOpen, setCancelOpen] = useState(false);
  const [, startTransition] = useTransition();
  // 「导入 CSV」走 Button 触发隐藏文件选择器（不再用 label 伪装按钮）
  const csvInputRef = useRef<HTMLInputElement>(null);

  const loadList = useCallback(() => {
    startTransition(async () => {
      const data = await listStocktakes({
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      // 页码越界自动收敛
      const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setList(data.stocktakes);
      setTotal(data.total);
    });
  }, [page, pageSize]);

  useEffect(() => {
    if (open) loadList();
  }, [open, loadList]);

  const doCreate = async (remark: string) => {
    const r = await createStocktake(remark);
    if (r.ok) {
      toast.success("盘点单已创建");
      void loadList();
      onChanged();
    }
    return r;
  };

  const openDetail = async (id: string) => {
    setLoadingDetail(true);
    setDetail(null);
    try {
      setDetail(await getStocktakeDetail(id));
    } finally {
      setLoadingDetail(false);
    }
  };

  const doConfirm = async () => {
    if (!detail) return;
    const r = await confirmStocktake({ stocktakeId: detail.id });
    if (r.ok) {
      toast.success(
        `盘点已确认：差异 ${r.diffCount} 项（盘盈 ${r.gainQty}，盘亏 ${r.lossQty}）`
      );
      setDetail(null);
      void loadList();
      onChanged();
    } else {
      toast.error(r.error);
    }
  };

  const doCancel = async () => {
    if (!detail) return;
    setCancelOpen(false);
    const r = await cancelStocktake({ stocktakeId: detail.id });
    if (r.ok) {
      toast.success("盘点单已取消");
      setDetail(null);
      void loadList();
    } else {
      toast.error(r.error);
    }
  };

  const changeQty = async (item: StocktakeDetailItem, qtyText: string) => {
    const qty = Number(qtyText);
    if (!Number.isInteger(qty) || qty < 0) {
      toast.error("实盘数需为非负整数");
      return;
    }
    const r = await updateStocktakeItem({
      stocktakeId: detail!.id,
      itemId: item.id,
      actualQty: qty,
    });
    if (r.ok) {
      if (detail) void openDetail(detail.id);
    } else {
      toast.error(r.error);
    }
  };

  const importCsv = async (file: File) => {
    if (!detail) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
      const rows: { barcode: string; actualQty: number }[] = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (i === 0 && /条码|barcode/i.test(line)) continue; // 跳过表头
        const [barcode, qtyStr] = line.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
        if (!barcode) continue;
        const actualQty = Number(qtyStr);
        if (!Number.isInteger(actualQty) || actualQty < 0) {
          toast.error(`第 ${i + 1} 行数量无效：${line}`);
          return;
        }
        rows.push({ barcode, actualQty });
      }
      if (rows.length === 0) {
        toast.error("未解析到有效数据（格式：barcode,actualQty）");
        return;
      }
      const r = await importStocktakeItems(detail.id, rows);
      if (r.ok) {
        toast.success(`已导入 ${r.matched} 项实盘数`);
        // 部分匹配：逐条报告未导入的条码，避免静默丢数据
        if (r.skipped.length > 0) {
          const preview = r.skipped
            .slice(0, 5)
            .map((s) => `${s.barcode}（${s.reason}）`)
            .join("、");
          toast.warning(
            `有 ${r.skipped.length} 个条码未导入：${preview}${r.skipped.length > 5 ? " 等" : ""}`,
            { id: "stocktake-import" }
          );
        }
        void openDetail(detail.id);
      } else {
        toast.error(r.error);
      }
    } catch {
      toast.error("CSV 解析失败");
    }
  };

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent size="xl">
          <SheetHeader className="border-b border-border/60 px-6 py-4">
            <SheetTitle className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-primary" />
              库存盘点
            </SheetTitle>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-3 p-6">
            <div className="flex shrink-0 justify-end">
              <Button size="md" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                新建盘点单
              </Button>
            </div>

            <DataTableShell>
              <DataTableBody>
                {list === null ? (
                  <DataTableState>加载中…</DataTableState>
                ) : list.length === 0 ? (
                  <DataTableState>暂无盘点单，点击右上角新建</DataTableState>
                ) : (
                  <div className="flex flex-col gap-2 p-3">
                    {list.map((s) => {
                  const st = statusBadge[s.status];
                  const hasDiff = s.gainQty + s.lossQty > 0;
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-card px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-body font-medium">{s.stocktakeNo}</span>
                          <Badge className={cn("rounded-md", st.cls)}>{st.text}</Badge>
                          {hasDiff && (
                            <Badge
                              className={cn(
                                "rounded-md",
                                s.lossQty > 0
                                  ? "bg-destructive/10 text-destructive"
                                  : "bg-warning/10 text-warning"
                              )}
                            >
                              {s.gainQty > 0 && `盈 ${s.gainQty}`}
                              {s.gainQty > 0 && s.lossQty > 0 ? " / " : ""}
                              {s.lossQty > 0 && `亏 ${s.lossQty}`}
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 text-caption text-muted-foreground">
                          {s.itemCount} 项
                          {s.staffName ? ` · ${s.staffName}` : ""}
                          {s.remark ? ` · ${s.remark}` : ""}
                          {" · "}
                          {new Date(s.createdAt).toLocaleString("zh-CN", {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </div>
                      <Button variant="outline" size="md" onClick={() => void openDetail(s.id)}>
                        <Eye className="h-4 w-4" />
                        详情
                      </Button>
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
                  total={total}
                  unit="张盘点单"
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                />
              </DataTableFooter>
            </DataTableShell>
          </div>
        </SheetContent>
      </Sheet>

      {/* 盘点单详情 */}
      <Sheet open={detail !== null} onOpenChange={(v) => !v && setDetail(null)}>
        <SheetContent size="xl">
          <SheetHeader className="border-b border-border/60 px-6 py-4">
            <SheetTitle>盘点详情 · {detail?.stocktakeNo}</SheetTitle>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
            {loadingDetail ? (
              <div className="text-caption text-muted-foreground">加载中…</div>
            ) : detail ? (
              <>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge className={cn("rounded-md", statusBadge[detail.status].cls)}>
                      {statusBadge[detail.status].text}
                    </Badge>
                    <span className="text-caption text-muted-foreground">
                      {new Date(detail.createdAt).toLocaleString("zh-CN")}
                      {detail.confirmedAt
                        ? ` · 确认于 ${new Date(detail.confirmedAt).toLocaleString("zh-CN")}`
                        : ""}
                    </span>
                  </div>
                  {detail.status === "DRAFT" && (
                    <div className="flex items-center gap-2">
                      <Button
                        variant="link"
                        size="md"
                        className="h-auto gap-1 px-0 text-caption font-medium"
                        onClick={() => csvInputRef.current?.click()}
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        导入 CSV
                      </Button>
                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv,text/csv"
                        className="hidden"
                        aria-hidden="true"
                        tabIndex={-1}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void importCsv(f);
                          e.target.value = "";
                        }}
                      />
                      <Button variant="secondary" size="md" onClick={() => setCancelOpen(true)}>
                        <XCircle className="h-3.5 w-3.5" />
                        取消
                      </Button>
                      <Button size="md" onClick={doConfirm}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        确认盘点
                      </Button>
                    </div>
                  )}
                </div>

                <div className="shrink-0 text-caption text-muted-foreground">
                  CSV 格式：第一列条码、第二列实盘数（如 6901234567890,12），示例见各商品条码
                </div>

                <DataTableShell>
                  <DataTableBody>
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-border/60 bg-muted/40">
                        <th className="px-4 py-2 text-label font-medium text-muted-foreground">商品 / 规格</th>
                        <th className="px-4 py-2 text-label font-medium text-muted-foreground">条码</th>
                        <th className="px-4 py-2 text-right text-label font-medium text-muted-foreground">账面</th>
                        <th className="px-4 py-2 text-right text-label font-medium text-muted-foreground">实盘</th>
                        <th className="px-4 py-2 text-right text-label font-medium text-muted-foreground">差异</th>
                        {detail.status === "DRAFT" && <th className="px-4 py-2" />}
                      </tr>
                    </thead>
                    <tbody>
                      {detail.items.map((it) => {
                        const diff = it.actualQty - it.bookQty;
                        return (
                          <tr
                            key={it.id}
                            className={cn(
                              "border-b border-border/40 last:border-0 hover:bg-secondary/40",
                              diff > 0 && "bg-success/[0.03]",
                              diff < 0 && "bg-destructive/[0.03]"
                            )}
                          >
                            <td className="px-4 py-2.5 font-medium">
                              {it.productName}
                              {/* 多规格商品的盘点明细按规格建行，规格名必须露出，
                                  否则同一商品的多行看起来像重复数据 */}
                              {it.skuName && (
                                <span className="ml-1.5 text-caption font-normal text-muted-foreground">
                                  {it.skuName}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-caption text-muted-foreground">
                              {it.skuBarcode ?? it.barcode ?? "—"}
                            </td>
                            <td className="tabular px-4 py-2.5 text-right">{it.bookQty}</td>
                            <td className="tabular px-4 py-2.5 text-right font-semibold">
                              {detail.status === "DRAFT" ? (
                                <input
                                  type="number"
                                  min={0}
                                  defaultValue={it.actualQty}
                                  onBlur={(e) => void changeQty(it, e.target.value)}
                                  className="h-7 w-16 rounded-md border border-input bg-card px-1.5 text-right text-sm outline-none focus:border-primary"
                                />
                              ) : (
                                it.actualQty
                              )}
                            </td>
                            <td
                              className={cn(
                                "tabular px-4 py-2.5 text-right font-semibold",
                                diff > 0 ? "text-success" : diff < 0 ? "text-destructive" : ""
                              )}
                            >
                              {diff > 0 ? `+${diff}` : diff}
                            </td>
                            {detail.status === "DRAFT" && <td className="px-4 py-2.5" />}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  </DataTableBody>
                </DataTableShell>
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <PromptDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="新建盘点单"
        description="仅快照启售商品的账面库存"
        label="盘点备注"
        placeholder="选填，如：月末全盘"
        maxLength={100}
        required={false}
        onSubmit={doCreate}
      />

      {/* 取消盘点单 */}
      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={(open) => setCancelOpen(open)}
        title="取消该盘点单？"
        description="取消后不可恢复，已录入的实盘数会一并丢弃。"
        confirmLabel="取消盘点单"
        tone="destructive"
        onConfirm={() => void doCancel()}
      />
    </>
  );
}