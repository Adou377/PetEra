"use client";

// P0-4：品牌 / 供应商主数据维护（列表 + 快速新增）
import { useEffect, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { listBrands, createBrand, listSuppliers, createSupplier } from "@/app/(app)/inventory/actions";
import type { BrandView, SupplierView } from "@/app/(app)/inventory/actions";

export function MasterDataDialog({
  open,
  onOpenChange,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const [brands, setBrands] = useState<BrandView[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  const [name, setName] = useState("");
  const [extra, setExtra] = useState("");
  const [extra2, setExtra2] = useState("");
  const [pending, startTransition] = useTransition();

  const load = () => {
    startTransition(async () => {
      const [b, s] = await Promise.all([listBrands(), listSuppliers()]);
      setBrands(b);
      setSuppliers(s);
    });
  };

  useEffect(() => {
    if (!open) return;
    load();
  }, [open]);

  const submit = (kind: "brand" | "supplier") => {
    const n = name.trim();
    if (!n) return toast.error("请输入名称");
    startTransition(async () => {
      const r =
        kind === "brand"
          ? await createBrand({ name: n, note: extra.trim() || null })
          : await createSupplier({
              name: n,
              contact: extra.trim() || null,
              phone: extra2.trim() || null,
            });
      if (r.ok) {
        toast.success(kind === "brand" ? "品牌已创建" : "供应商已创建");
        setName("");
        setExtra("");
        setExtra2("");
        load();
        onChanged();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>品牌 / 供应商</DialogTitle>
          <DialogDescription>维护主数据后，可在新建商品时直接选择</DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="brand">
          <TabsList>
            <TabsTrigger value="brand">品牌</TabsTrigger>
            <TabsTrigger value="supplier">供应商</TabsTrigger>
          </TabsList>

          <TabsContent value="brand" className="mt-4 space-y-3">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Label>品牌名称</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：皇家" />
              </div>
              <div className="flex-1">
                <Label>备注（选填）</Label>
                <Input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="选填" />
              </div>
              <Button onClick={() => submit("brand")} disabled={pending}>
                <Plus className="h-3.5 w-3.5" />
                新增
              </Button>
            </div>
            <div className="max-h-64 space-y-1 overflow-y-auto">
              {brands.length === 0 ? (
                <div className="py-6 text-center text-caption text-muted-foreground">暂无品牌</div>
              ) : (
                brands.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-lg bg-secondary/50 px-3 py-2"
                  >
                    <span className="text-body font-medium">{b.name}</span>
                    <span className="text-caption text-muted-foreground">
                      {b.productCount} 件商品{b.note ? ` · ${b.note}` : ""}
                    </span>
                  </div>
                ))
              )}
            </div>
          </TabsContent>

          <TabsContent value="supplier" className="mt-4 space-y-3">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Label>供应商名称</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：华南宠物用品" />
              </div>
              <div className="w-24">
                <Label>联系人</Label>
                <Input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="选填" />
              </div>
              <div className="w-28">
                <Label>电话</Label>
                <Input value={extra2} onChange={(e) => setExtra2(e.target.value)} placeholder="选填" className="tabular" />
              </div>
              <Button onClick={() => submit("supplier")} disabled={pending}>
                <Plus className="h-3.5 w-3.5" />
                新增
              </Button>
            </div>
            <div className="max-h-64 space-y-1 overflow-y-auto">
              {suppliers.length === 0 ? (
                <div className="py-6 text-center text-caption text-muted-foreground">暂无供应商</div>
              ) : (
                suppliers.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-lg bg-secondary/50 px-3 py-2"
                  >
                    <span className="text-body font-medium">{s.name}</span>
                    <span className="text-caption text-muted-foreground">
                      {[s.contact, s.phone].filter(Boolean).join(" · ") || "—"}
                      {` · ${s.productCount} 件商品`}
                    </span>
                  </div>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
