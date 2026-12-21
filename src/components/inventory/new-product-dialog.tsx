"use client";

import { useEffect, useState, useTransition } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { toast } from "sonner";
import {
  createProduct,
  listBrands,
  listSuppliers,
  createBrand,
  createSupplier,
} from "@/app/(app)/inventory/actions";
import type { BrandView, SupplierView } from "@/app/(app)/inventory/actions";

type SkuRow = {
  name: string;
  barcode: string;
  costPrice: string;
  retailPrice: string;
  stock: string;
};

const emptySku = (): SkuRow => ({ name: "", barcode: "", costPrice: "", retailPrice: "", stock: "0" });

export function NewProductDialog({
  open,
  categories,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  categories: { id: string; name: string }[];
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="workspace">
        {open && <ProductForm categories={categories} onCreated={onCreated} onOpenChange={onOpenChange} />}
      </DialogContent>
    </Dialog>
  );
}

function ProductForm({
  categories,
  onCreated,
  onOpenChange,
}: {
  categories: { id: string; name: string }[];
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [name, setName] = useState("");
  const [brands, setBrands] = useState<BrandView[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  const [brandId, setBrandId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [spec, setSpec] = useState("");
  const [barcode, setBarcode] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [retailPrice, setRetailPrice] = useState("");
  const [stock, setStock] = useState("0");
  const [threshold, setThreshold] = useState("0");
  // P0-4：多规格
  const [skus, setSkus] = useState<SkuRow[]>([]);
  // 快捷新建品牌 / 供应商
  const [quickKind, setQuickKind] = useState<"brand" | "supplier" | null>(null);
  const [pending, startTransition] = useTransition();

  const loadMaster = () => {
    Promise.all([listBrands(), listSuppliers()])
      .then(([b, s]) => {
        setBrands(b);
        setSuppliers(s);
      })
      .catch(() => {
        setBrands([]);
        setSuppliers([]);
      });
  };

  useEffect(() => {
    loadMaster();
  }, []);

  const hasSkus = skus.length > 0;

  const quickCreate = async (name: string) => {
    const r = quickKind === "supplier" ? await createSupplier({ name }) : await createBrand({ name });
    if (r.ok) {
      toast.success(quickKind === "supplier" ? "供应商已创建" : "品牌已创建");
      loadMaster();
    }
    return r;
  };

  const updateSku = (idx: number, patch: Partial<SkuRow>) => {
    setSkus((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const submit = () => {
    if (!categoryId) return toast.error("请选择分类");
    if (!name.trim()) return toast.error("请输入商品名称");

    if (hasSkus) {
      const parsedSkus: { name: string; barcode: string | null; costPrice: number; retailPrice: number; stock: number }[] = [];
      for (const s of skus) {
        const cost = parseFloat(s.costPrice);
        const retail = parseFloat(s.retailPrice);
        const st = parseInt(s.stock);
        if (!s.name.trim()) return toast.error("请填写规格名称");
        if (Number.isNaN(cost) || cost < 0) return toast.error(`规格「${s.name}」进价不正确`);
        if (Number.isNaN(retail) || retail <= 0) return toast.error(`规格「${s.name}」零售价不正确`);
        if (Number.isNaN(st) || st < 0) return toast.error(`规格「${s.name}」库存不正确`);
        parsedSkus.push({
          name: s.name.trim(),
          barcode: s.barcode.trim() || null,
          costPrice: cost,
          retailPrice: retail,
          stock: st,
        });
      }
      if (new Set(parsedSkus.map((s) => s.name)).size !== parsedSkus.length) {
        return toast.error("规格名称不可重复");
      }
      const th = parseInt(threshold);
      if (Number.isNaN(th) || th < 0) return toast.error("请输入正确的预警阈值");

      startTransition(async () => {
        const r = await createProduct({
          categoryId,
          name: name.trim(),
          brandId: brandId || null,
          supplierId: supplierId || null,
          spec: null,
          barcode: null,
          costPrice: Math.min(...parsedSkus.map((s) => s.costPrice)),
          retailPrice: Math.min(...parsedSkus.map((s) => s.retailPrice)),
          stock: parsedSkus.reduce((n, s) => n + s.stock, 0),
          warningThreshold: th,
          skus: parsedSkus,
        });
        if (r.ok) {
          toast.success("商品已创建");
          onCreated();
        } else {
          toast.error(r.error);
        }
      });
      return;
    }

    const cost = parseFloat(costPrice);
    const retail = parseFloat(retailPrice);
    const st = parseInt(stock);
    const th = parseInt(threshold);
    if (Number.isNaN(cost) || cost < 0) return toast.error("请输入正确的进价");
    if (Number.isNaN(retail) || retail <= 0) return toast.error("请输入正确的零售价");
    if (Number.isNaN(st) || st < 0) return toast.error("请输入正确的初始库存");
    if (Number.isNaN(th) || th < 0) return toast.error("请输入正确的预警阈值");

    startTransition(async () => {
      const r = await createProduct({
        categoryId,
        name: name.trim(),
        brandId: brandId || null,
        supplierId: supplierId || null,
        spec: spec.trim() || null,
        barcode: barcode.trim() || null,
        costPrice: cost,
        retailPrice: retail,
        stock: st,
        warningThreshold: th,
      });
      if (r.ok) {
        toast.success("商品已创建");
        onCreated();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle hint="录入进销存基础信息，支持品牌、供应商与多规格 SKU">新建商品</DialogTitle>
      </DialogHeader>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>分类</Label>
            <SelectField
              value={categoryId}
              onValueChange={setCategoryId}
              options={categories.map((c) => ({ value: c.id, label: c.name }))}
            />
          </div>
          <div>
            <Label>条码（选填）</Label>
            <Input
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="支持扫码枪"
              className="tabular"
              disabled={hasSkus}
            />
          </div>
        </div>

        <div>
          <Label>商品名称</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：全价猫粮 2kg" />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>品牌</Label>
            <div className="flex gap-1.5">
              <SelectField
                value={brandId}
                onValueChange={setBrandId}
                placeholder="不指定"
                options={brands.map((b) => ({ value: b.id, label: b.name }))}
              />
              <Button size="icon-sm" title="新建品牌" onClick={() => setQuickKind("brand")}>
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div>
            <Label>供应商</Label>
            <div className="flex gap-1.5">
              <SelectField
                value={supplierId}
                onValueChange={setSupplierId}
                placeholder="不指定"
                options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
              />
              <Button size="icon-sm" title="新建供应商" onClick={() => setQuickKind("supplier")}>
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {/* P0-4：多规格 */}
        <div className="rounded-lg border border-border/60 bg-secondary/30 p-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-body font-medium">多规格（选填）</div>
              <div className="text-caption text-muted-foreground">
                如 2kg / 5kg；添加规格后价格与库存按规格维护
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSkus((prev) => [...prev, emptySku()])}
              disabled={skus.length >= 20}
            >
              <Plus className="h-3.5 w-3.5" />
              添加规格
            </Button>
          </div>

          {hasSkus && (
            <div className="mt-3 space-y-2">
              {/* 桌面：带列标题的密集网格；窄窗口降级为带字段标签的卡片行 */}
              <div className="hidden gap-1.5 px-1 text-caption text-muted-foreground md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_80px_80px_70px_32px]">
                <span>规格名</span>
                <span>条码</span>
                <span>进价</span>
                <span>售价</span>
                <span>库存</span>
                <span />
              </div>
              {skus.map((s, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-border/60 bg-card p-2.5 md:border-0 md:bg-transparent md:p-0"
                >
                  <div className="grid gap-2 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_80px_80px_70px_32px] md:items-center md:gap-1.5">
                    <SkuField label="规格名">
                      <Input
                        value={s.name}
                        onChange={(e) => updateSku(idx, { name: e.target.value })}
                        placeholder="规格名"
                        aria-label="规格名"
                        className="h-8 min-w-0 text-sm"
                      />
                    </SkuField>
                    <SkuField label="条码">
                      <Input
                        value={s.barcode}
                        onChange={(e) => updateSku(idx, { barcode: e.target.value })}
                        placeholder="条码"
                        aria-label="条码"
                        className="tabular h-8 min-w-0 text-sm"
                      />
                    </SkuField>
                    <SkuField label="进价">
                      <Input
                        value={s.costPrice}
                        onChange={(e) => updateSku(idx, { costPrice: e.target.value })}
                        placeholder="进价"
                        aria-label="进价"
                        inputMode="decimal"
                        className="tabular h-8 min-w-0 text-sm"
                      />
                    </SkuField>
                    <SkuField label="售价">
                      <Input
                        value={s.retailPrice}
                        onChange={(e) => updateSku(idx, { retailPrice: e.target.value })}
                        placeholder="售价"
                        aria-label="售价"
                        inputMode="decimal"
                        className="tabular h-8 min-w-0 text-sm"
                      />
                    </SkuField>
                    <SkuField label="库存">
                      <Input
                        value={s.stock}
                        onChange={(e) => updateSku(idx, { stock: e.target.value })}
                        placeholder="库存"
                        aria-label="库存"
                        inputMode="numeric"
                        className="tabular h-8 min-w-0 text-sm"
                      />
                    </SkuField>
                    <button
                      type="button"
                      title="删除规格"
                      onClick={() => setSkus((prev) => prev.filter((_, i) => i !== idx))}
                      className="justify-self-end rounded p-1 text-muted-foreground hover:text-destructive md:justify-self-auto"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              <div className="text-caption text-muted-foreground">
                共 {skus.length} 个规格 · 库存合计{" "}
                {skus.reduce((n, s) => n + (parseInt(s.stock) || 0), 0)}
              </div>
            </div>
          )}
        </div>

        {!hasSkus && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>规格（选填）</Label>
                <Input value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="如：2kg" />
              </div>
              <div>
                <Label>初始库存</Label>
                <Input
                  type="number"
                  min={0}
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                  className="tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>进价（元）</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.01}
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value)}
                  placeholder="0.00"
                  className="tabular"
                />
              </div>
              <div>
                <Label>零售价（元）</Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.01}
                  value={retailPrice}
                  onChange={(e) => setRetailPrice(e.target.value)}
                  placeholder="0.00"
                  className="tabular"
                />
              </div>
            </div>
          </>
        )}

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
            {pending ? "创建中…" : "创建商品"}
          </Button>
        </div>
      </div>

      <PromptDialog
        open={quickKind !== null}
        onOpenChange={(v) => {
          if (!v) setQuickKind(null);
        }}
        title={quickKind === "supplier" ? "新建供应商" : "新建品牌"}
        description={quickKind === "supplier" ? "新建后可在供应商下拉中直接选择" : "新建后可在品牌下拉中直接选择"}
        label={quickKind === "supplier" ? "供应商名称" : "品牌名称"}
        placeholder={quickKind === "supplier" ? "如：华南宠物用品" : "如：皇家"}
        onSubmit={quickCreate}
      />
    </>
  );
}

// 多规格字段容器：窄窗口显示字段标签，桌面端仅显示列标题
function SkuField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 md:gap-0">
      <span className="text-caption text-muted-foreground md:hidden">{label}</span>
      {children}
    </label>
  );
}
