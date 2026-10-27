"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { toast } from "sonner";
import {
  recordStockIn,
  recordStockOut,
  recordWastage,
  updateStockThreshold,
} from "@/app/(app)/inventory/actions";
import type { ProductView } from "@/app/(app)/inventory/actions";

const KIND_META = {
  in: { title: "入库", desc: "采购到货，库存增加", fn: recordStockIn },
  out: { title: "出库", desc: "销售 / 领用出库", fn: recordStockOut },
  wastage: { title: "报损", desc: "破损、过期等损失", fn: recordWastage },
} as const;

export function StockOpDialog({
  open,
  product,
  kind,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  product: ProductView;
  kind: "in" | "out" | "wastage";
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const [quantity, setQuantity] = useState("");
  const [remark, setRemark] = useState("");
  // P0-4：多规格出入库
  const [skuId, setSkuId] = useState(product.skus[0]?.id ?? "");
  // P1-B：入库批次/效期（仅入库显示）
  const [batchNo, setBatchNo] = useState("");
  const [productionDate, setProductionDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [pending, startTransition] = useTransition();

  const meta = KIND_META[kind];
  const hasSkus = product.skus.length > 0;
  const currentSku = product.skus.find((s) => s.id === skuId) ?? null;
  const currentStock = currentSku?.stock ?? product.stock;

  const submit = () => {
    const q = parseInt(quantity);
    if (Number.isNaN(q) || q <= 0) return toast.error("请输入正确的数量");
    if (hasSkus && !skuId) return toast.error("请选择规格");
    if (kind === "wastage" && q > currentStock)
      return toast.error(`报损数量超过当前库存 ${currentStock}`);

    startTransition(async () => {
      const payload = {
        productId: product.id,
        quantity: q,
        remark: remark.trim(),
        ...(hasSkus && skuId ? { skuId } : {}),
        ...(kind === "in"
          ? {
              batchNo: batchNo.trim() || undefined,
              productionDate: productionDate || null,
              expiryDate: expiryDate || null,
            }
          : {}),
      };
      const r = await meta.fn(payload);
      if (r.ok) {
        toast.success(
          `${meta.title}成功，当前库存 ${(r as { balanceAfter: number }).balanceAfter}`
        );
        onDone();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{meta.title} · {product.name}</DialogTitle>
          <DialogDescription>
            {meta.desc}
            {currentSku ? ` · 规格 ${currentSku.name}` : ""}，当前库存 {currentStock}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {hasSkus && (
            <div>
              <Label>规格</Label>
              <SelectField
                value={skuId}
                onValueChange={setSkuId}
                options={product.skus.map((s) => ({
                  value: s.id,
                  label: `${s.name}（库存 ${s.stock}）`,
                }))}
              />
            </div>
          )}
          <div>
            <Label>数量</Label>
            <Input
              type="number"
              min={1}
              autoFocus
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder="正整数"
              className="tabular"
            />
          </div>
          <div>
            <Label>备注（选填）</Label>
            <Textarea
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder={kind === "wastage" ? "如：临期破损" : "如：供应商到货"}
            />
          </div>
          {kind === "in" && (
            <>
              <div>
                <Label>批次号（选填，留空自动生成）</Label>
                <Input
                  value={batchNo}
                  onChange={(e) => setBatchNo(e.target.value)}
                  placeholder="如 202609A01"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>生产日期</Label>
                  <Input
                    type="date"
                    value={productionDate}
                    onChange={(e) => setProductionDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label>效期</Label>
                  <Input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                  />
                </div>
              </div>
            </>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button
              onClick={submit}
              disabled={pending}
              variant={kind === "wastage" ? "destructive" : "default"}
            >
              <Check className="h-4 w-4" />
              {pending ? "处理中…" : `确认${meta.title}`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ThresholdDialog({
  open,
  product,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  product: ProductView;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const [threshold, setThreshold] = useState(String(product.warningThreshold));
  const [pending, startTransition] = useTransition();

  const submit = () => {
    const t = parseInt(threshold);
    if (Number.isNaN(t) || t < 0) return toast.error("请输入非负整数");
    startTransition(async () => {
      const r = await updateStockThreshold({
        productId: product.id,
        warningThreshold: t,
      });
      if (r.ok) {
        toast.success("预警阈值已更新");
        onDone();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>预警阈值 · {product.name}</DialogTitle>
          <DialogDescription>库存低于该值时在看板与列表高亮提醒</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>预警阈值</Label>
            <Input
              type="number"
              min={0}
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              className="tabular"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button onClick={submit} disabled={pending}>
              <Check className="h-4 w-4" />
              {pending ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
