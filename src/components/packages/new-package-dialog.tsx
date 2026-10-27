"use client";

import { useEffect, useState, useTransition } from "react";
import { Check, Plus, X, Scissors, Boxes } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { toast } from "sonner";
import {
  createPackageType,
  getPackageFormData,
} from "@/app/(app)/packages/actions";

type ItemDraft = {
  clientId: string; // 客户端稳定 key，避免用 index 作 key 导致删除中间项时状态错位
  kind: "SERVICE" | "PRODUCT";
  refId: string;
  quantity: number;
};

type FormData = {
  services: { id: string; name: string; standardPrice: number }[];
  products: { id: string; name: string; retailPrice: number }[];
};

// 模块级自增计数器，保证每个新建项目行拿到稳定且唯一的 clientId
let itemIdCounter = 0;
const nextItemId = () => `pkg-item-${++itemIdCounter}`;

export function NewPackageDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  // 表单选项数据上移到 Dialog 层：仅在首次 open 时拉取一次并缓存，
  // 避免 PackageForm 每次 remount 都重复请求（服务/商品列表变更不频繁）。
  const [formData, setFormData] = useState<FormData | null>(null);
  useEffect(() => {
    if (open && formData === null) {
      getPackageFormData()
        .then((d) => setFormData(d))
        .catch(() => setFormData(null));
    }
  }, [open, formData]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        {open && (
          <PackageForm
            formData={formData}
            onCreated={onCreated}
            onOpenChange={onOpenChange}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PackageForm({
  formData,
  onCreated,
  onOpenChange,
}: {
  formData: FormData | null;
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  const [kind, setKind] = useState<"COUNT" | "COMBO">("COUNT");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [validMonths, setValidMonths] = useState("6");
  const [items, setItems] = useState<ItemDraft[]>([
    { clientId: nextItemId(), kind: "SERVICE", refId: "", quantity: 1 },
  ]);
  const [pending, startTransition] = useTransition();

  const updateItemKind = (clientId: string, k: "SERVICE" | "PRODUCT") => {
    setItems((prev) =>
      prev.map((it) => (it.clientId === clientId ? { ...it, kind: k, refId: "" } : it))
    );
  };

  const changeKind = (k: "COUNT" | "COMBO") => {
    setKind(k);
    if (k === "COUNT") {
      setItems([{ clientId: nextItemId(), kind: "SERVICE", refId: "", quantity: 1 }]);
    }
  };

  const handleSubmit = () => {
    if (!name.trim()) return toast.error("请输入套餐名称");
    const priceNum = parseFloat(price);
    if (Number.isNaN(priceNum) || priceNum <= 0) return toast.error("请输入正确的价格");
    const months = parseInt(validMonths);
    if (Number.isNaN(months) || months < 1) return toast.error("有效期至少 1 个月");

    const validItems = items.filter((i) => i.refId);
    if (validItems.length === 0) return toast.error("请至少添加一个项目");
    if (validItems.some((i) => i.quantity < 1)) return toast.error("项目次数需大于 0");

    if (kind === "COUNT") {
      if (validItems.length !== 1) return toast.error("次卡仅支持一个服务项目");
      if (validItems[0].kind !== "SERVICE") return toast.error("次卡仅支持服务项目");
    }

    startTransition(async () => {
      const r = await createPackageType({
        kind,
        name: name.trim(),
        price: priceNum,
        validMonths: months,
        items: validItems.map((i) => ({ kind: i.kind, refId: i.refId, quantity: i.quantity })),
      });
      if (r.ok) {
        toast.success("套餐已创建");
        onCreated();
      } else {
        toast.error(r.error);
      }
    });
  };

  const serviceOptions = formData?.services ?? [];
  const productOptions = formData?.products ?? [];

  return (
    <>
      <DialogHeader>
        <DialogTitle>新建套餐</DialogTitle>
        <DialogDescription>定义次卡或组合套餐，售出后自动挂到会员名下</DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        {/* 套餐类型 */}
        <div className="grid grid-cols-2 gap-3">
          <TypeCard
            active={kind === "COUNT"}
            title="次卡"
            desc="单一服务固定次数"
            onClick={() => changeKind("COUNT")}
          />
          <TypeCard
            active={kind === "COMBO"}
            title="组合套餐"
            desc="多服务/商品打包"
            onClick={() => changeKind("COMBO")}
          />
        </div>

        {/* 名称 + 价格 + 有效期 */}
        <div className="space-y-2">
          <div>
            <Label>套餐名称</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={kind === "COUNT" ? "如：洗澡 10 次卡" : "如：新宠到家礼包"}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>价格（元）</Label>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step={0.01}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="0.00"
                className="tabular"
              />
            </div>
            <div>
              <Label>有效期（月）</Label>
              <Input
                type="number"
                min={1}
                value={validMonths}
                onChange={(e) => setValidMonths(e.target.value)}
                className="tabular"
              />
            </div>
          </div>
        </div>

        {/* 项目构成 */}
        <div className="space-y-2">
          <Label>套餐内容</Label>
          <div className="space-y-2">
            {items.map((item) => (
              <div key={item.clientId} className="flex items-center gap-2 rounded-lg bg-secondary/50 p-2">
                <div className="flex shrink-0 overflow-hidden rounded-md border border-border/60">
                  <button
                    type="button"
                    onClick={() => updateItemKind(item.clientId, "SERVICE")}
                    className={item.kind === "SERVICE" ? "flex items-center gap-1 bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground" : "flex items-center gap-1 bg-card px-2 py-1 text-[11px] text-muted-foreground"}
                  >
                    <Scissors className="h-3 w-3" />
                    服务
                  </button>
                  <button
                    type="button"
                    onClick={() => updateItemKind(item.clientId, "PRODUCT")}
                    className={item.kind === "PRODUCT" ? "flex items-center gap-1 bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground" : "flex items-center gap-1 bg-card px-2 py-1 text-[11px] text-muted-foreground"}
                  >
                    <Boxes className="h-3 w-3" />
                    商品
                  </button>
                </div>

                <SelectField
                  size="sm"
                  value={item.refId}
                  onValueChange={(v) =>
                    setItems((prev) =>
                      prev.map((it) => (it.clientId === item.clientId ? { ...it, refId: v } : it))
                    )
                  }
                  placeholder={`选择${item.kind === "SERVICE" ? "服务" : "商品"}…`}
                  className="min-w-0 flex-1"
                  options={(item.kind === "SERVICE" ? serviceOptions : productOptions).map((opt) => ({
                    value: opt.id,
                    label: `${opt.name}（¥${("standardPrice" in opt ? opt.standardPrice : opt.retailPrice).toFixed(2)}）`,
                  }))}
                />

                <div className="flex items-center gap-1 text-caption text-muted-foreground">
                  ×
                  <input
                    type="number"
                    min={1}
                    value={item.quantity}
                    onChange={(e) => {
                      const q = parseInt(e.target.value);
                      setItems((prev) =>
                        prev.map((it) =>
                          it.clientId === item.clientId ? { ...it, quantity: Number.isNaN(q) ? 1 : Math.max(1, q) } : it
                        )
                      );
                    }}
                    className="tabular h-8 w-12 rounded-md border border-border/60 bg-card px-1 text-center text-body outline-none focus:border-primary/50"
                  />
                </div>

                {kind === "COMBO" && items.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setItems((prev) => prev.filter((it) => it.clientId !== item.clientId))}
                    className="text-destructive"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ))}
          </div>

          {kind === "COMBO" && (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => setItems((prev) => [...prev, { clientId: nextItemId(), kind: "SERVICE", refId: "", quantity: 1 }])}
            >
              <Plus className="h-3.5 w-3.5" />
              添加项目
            </Button>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            <Check className="h-4 w-4" />
            {pending ? "创建中…" : "创建套餐"}
          </Button>
        </div>
      </div>
    </>
  );
}

function TypeCard({
  active,
  title,
  desc,
  onClick,
}: {
  active: boolean;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "rounded-xl border border-primary bg-primary-soft px-3 py-2.5 text-left transition-colors"
          : "rounded-xl border border-border/60 bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40"
      }
    >
      <div className="text-body font-semibold">{title}</div>
      <div className="text-caption text-muted-foreground">{desc}</div>
    </button>
  );
}
