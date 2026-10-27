"use client";

import { useEffect, useState, useTransition } from "react";
import { Check, Gift, History, X } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  getRedemptionCatalog,
  searchRedeemMembers,
  redeemProduct,
} from "@/app/(app)/redemption/actions";
import type { RedeemMember } from "@/app/(app)/redemption/actions";

type Catalog = {
  products: {
    id: string;
    name: string;
    brand: string | null;
    spec: string | null;
    stock: number;
    pointsCost: number;
  }[];
  redemptions: {
    id: string;
    redemptionNo: string;
    memberName: string;
    productName: string;
    quantity: number;
    pointsCost: number;
    totalPoints: number;
    status: string;
    createdAt: string;
  }[];
};

export function RedemptionPage() {
  const [tab, setTab] = useState<"shop" | "records">("shop");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [activeProduct, setActiveProduct] = useState<Catalog["products"][number] | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // reloadKey 变化（兑换成功）时重新拉取目录与记录
  useEffect(() => {
    getRedemptionCatalog().then(setCatalog).catch(() => setCatalog(null));
  }, [reloadKey]);

  return (
    <div className="space-y-6">
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList stretch="responsive">
          <TabsTrigger value="shop">
            <Gift className="h-3.5 w-3.5" />
            兑换专区
          </TabsTrigger>
          <TabsTrigger value="records">
            <History className="h-3.5 w-3.5" />
            兑换记录
          </TabsTrigger>
        </TabsList>

        <TabsContent value="shop" className="mt-4">
          {(catalog?.products.length ?? 0) === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl bg-card py-16 ring-1 ring-foreground/10">
              <Gift className="h-8 w-8 text-muted-foreground" />
              <p className="text-body text-muted-foreground">
                还没有可兑换商品，去商品管理里标记「允许积分兑换」
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {catalog?.products.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col gap-3 rounded-xl bg-card p-5 ring-1 ring-foreground/10"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-body font-medium">{p.name}</div>
                      {p.spec && (
                        <div className="text-caption text-muted-foreground">{p.spec}</div>
                      )}
                    </div>
                    <div className="rounded-lg bg-primary-soft px-2 py-1 text-caption font-medium text-primary">
                      {p.pointsCost.toLocaleString("zh-CN")} 积分
                    </div>
                  </div>
                  <div className="text-caption text-muted-foreground">
                    {p.brand ?? "无品牌"} · 库存 {p.stock}
                  </div>
                  <div className="mt-auto">
                    <Button
                      className="w-full"
                      size="sm"
                      disabled={p.stock <= 0}
                      onClick={() => setActiveProduct(p)}
                    >
                      <Gift className="h-4 w-4" />
                      兑换
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="records" className="mt-4">
          <RecordsTable rows={catalog?.redemptions ?? []} />
        </TabsContent>
      </Tabs>

      {activeProduct && (
        <RedeemDialog
          product={activeProduct}
          open={!!activeProduct}
          onOpenChange={(v) => !v && setActiveProduct(null)}
          onDone={() => {
            setActiveProduct(null);
            setReloadKey((k) => k + 1);
            toast.success("兑换成功");
          }}
        />
      )}
    </div>
  );
}

function RecordsTable({ rows }: { rows: Catalog["redemptions"] }) {
  return (
    <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      <table className="w-full text-body">
        <thead className="text-caption text-muted-foreground">
          <tr className="border-b border-border/60">
            <th className="px-4 py-3 text-left font-medium">单号</th>
            <th className="px-4 py-3 text-left font-medium">会员</th>
            <th className="px-4 py-3 text-left font-medium">商品</th>
            <th className="px-4 py-3 text-right font-medium">数量</th>
            <th className="px-4 py-3 text-right font-medium">积分</th>
            <th className="px-4 py-3 text-left font-medium">时间</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4 py-12 text-center text-caption text-muted-foreground">
                暂无兑换记录
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id} className="border-b border-border/40 last:border-0">
                <td className="px-4 py-3 tabular">{r.redemptionNo}</td>
                <td className="px-4 py-3">{r.memberName}</td>
                <td className="px-4 py-3">{r.productName}</td>
                <td className="px-4 py-3 text-right tabular">×{r.quantity}</td>
                <td className="px-4 py-3 text-right tabular">
                  {r.totalPoints.toLocaleString("zh-CN")}
                </td>
                <td className="px-4 py-3 text-caption text-muted-foreground">
                  {new Date(r.createdAt).toLocaleString("zh-CN", {
                    month: "2-digit",
                    day: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function RedeemDialog({
  product,
  open,
  onOpenChange,
  onDone,
}: {
  product: Catalog["products"][number];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const [memberQuery, setMemberQuery] = useState("");
  const [members, setMembers] = useState<RedeemMember[]>([]);
  const [selected, setSelected] = useState<RedeemMember | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!memberQuery.trim()) return;
    const timer = setTimeout(async () => {
      try {
        setMembers(await searchRedeemMembers(memberQuery.trim()));
      } catch {
        setMembers([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [memberQuery]);

  const onMemberQueryChange = (v: string) => {
    setMemberQuery(v);
    if (!v.trim()) setMembers([]);
  };

  const selectMember = (m: RedeemMember) => {
    setSelected(m);
    setMembers([]);
    setMemberQuery("");
  };

  const clearMember = () => setSelected(null);

  const qty = Math.max(1, parseInt(quantity || "1", 10) || 1);
  const needPoints = product.pointsCost * qty;
  const enough = selected ? selected.availablePoints >= needPoints : false;

  const handleSubmit = () => {
    if (!selected) return toast.error("请选择会员");
    if (!enough) return toast.error("该会员积分不足");

    startTransition(async () => {
      const r = await redeemProduct({
        memberId: selected.id,
        productId: product.id,
        quantity: qty,
      });
      if (r.ok) {
        onDone();
        onOpenChange(false);
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>积分兑换 · {product.name}</DialogTitle>
          <DialogDescription>
            {product.spec ?? product.brand ?? ""} · 单价{" "}
            {product.pointsCost.toLocaleString("zh-CN")} 积分
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 会员 */}
          <div>
            <Label>会员</Label>
            {selected ? (
              <div className="flex items-center justify-between rounded-lg bg-secondary/60 px-3 py-2">
                <div>
                  <span className="text-body font-medium">{selected.name}</span>
                  <span className="ml-2 text-caption text-muted-foreground">{selected.phone}</span>
                  <span className="ml-3 text-caption font-medium text-primary">
                    {selected.availablePoints.toLocaleString("zh-CN")} 积分
                  </span>
                </div>
                <Button variant="ghost" size="icon-xs" onClick={clearMember}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : (
              <div className="relative">
                <Input
                  placeholder="搜索会员姓名 / 手机号"
                  value={memberQuery}
                  onChange={(e) => onMemberQueryChange(e.target.value)}
                />
                {members.length > 0 && (
                  <div className="absolute z-30 mt-1 w-full space-y-1 rounded-xl border border-border/60 bg-popover p-1.5 shadow-popover">
                    {members.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => selectMember(m)}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-secondary"
                      >
                        <div>
                          <div className="text-body">{m.name}</div>
                          <div className="text-caption text-muted-foreground">{m.phone}</div>
                        </div>
                        <span className="text-caption font-medium text-primary">
                          {m.availablePoints.toLocaleString("zh-CN")} 积分
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 数量 */}
          <div>
            <Label>兑换数量</Label>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={Math.max(1, product.stock)}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="tabular"
            />
            <p className="mt-1 text-caption text-muted-foreground">
              库存 {product.stock}，最多可换 {Math.max(0, product.stock)} 件
            </p>
          </div>

          {/* 汇总 */}
          <div className="rounded-lg bg-secondary/60 px-3 py-2.5">
            <div className="flex items-center justify-between text-body">
              <span className="text-muted-foreground">需扣除积分</span>
              <span className="tabular font-semibold">
                {needPoints.toLocaleString("zh-CN")}
                {selected && (
                  <span className={enough ? "ml-1 text-caption text-muted-foreground" : "ml-1 text-caption text-destructive"}>
                    / 现有 {selected.availablePoints.toLocaleString("zh-CN")}
                    {!enough && "（不足）"}
                  </span>
                )}
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button onClick={handleSubmit} disabled={pending || !selected}>
              <Check className="h-4 w-4" />
              {pending ? "兑换中…" : "确认兑换"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
