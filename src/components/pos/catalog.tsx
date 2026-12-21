"use client";

import { useState } from "react";
import Link from "next/link";
import { Search, Scissors, Boxes, Package } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePosCart } from "@/stores/pos-cart";
import { cn } from "@/lib/utils";

export type PosCatalogProductSku = {
  id: string;
  name: string;
  retailPrice: number;
  stock: number;
};

export type PosCatalogProduct = {
  id: string;
  name: string;
  brand: string | null;
  spec: string | null;
  retailPrice: number;
  stock: number;
  // P0-4：多规格（为空表示无规格商品）
  skus: PosCatalogProductSku[];
};

export type PosCatalog = {
  serviceCategories: {
    id: string;
    name: string;
    services: {
      id: string;
      name: string;
      standardPrice: number;
      durationMin: number | null;
    }[];
  }[];
  productCategories: {
    id: string;
    name: string;
    products: PosCatalogProduct[];
  }[];
  packageTypes: {
    id: string;
    kind: "COUNT" | "COMBO";
    name: string;
    price: number;
    validMonths: number;
    items: {
      id: string;
      kind: string;
      name: string;
      quantity: number;
    }[];
  }[];
};

export function Catalog({ catalog }: { catalog: PosCatalog }) {
  const addItem = usePosCart((s) => s.addItem);
  const [query, setQuery] = useState("");
  // P0-4：多规格商品需先选规格再入车
  const [skuProduct, setSkuProduct] = useState<PosCatalogProduct | null>(null);

  const q = query.trim().toLowerCase();
  const matches = (name: string) => !q || name.toLowerCase().includes(q);

  // 统计总数与搜索过滤后的可见数，用于区分「无数据」与「搜索无结果」两种空态
  const totalServices = catalog.serviceCategories.reduce(
    (n, c) => n + c.services.length,
    0
  );
  const visibleServices = catalog.serviceCategories.reduce(
    (n, c) => n + c.services.filter((s) => matches(s.name)).length,
    0
  );
  const totalProducts = catalog.productCategories.reduce(
    (n, c) => n + c.products.length,
    0
  );
  const visibleProducts = catalog.productCategories.reduce(
    (n, c) => n + c.products.filter((p) => matches(p.name)).length,
    0
  );
  const filteredPackages = catalog.packageTypes.filter((pt) => matches(pt.name));

  return (
    <div className="flex h-full flex-col">
      <div className="relative mb-3 shrink-0">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="搜索服务 / 商品"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9"
        />
      </div>

      <Tabs defaultValue="services" className="min-h-0 flex-1">
        <TabsList stretch="full" className="shrink-0">
          <TabsTrigger value="services">
            <Scissors className="h-3.5 w-3.5" />
            服务
          </TabsTrigger>
          <TabsTrigger value="products">
            <Boxes className="h-3.5 w-3.5" />
            商品
          </TabsTrigger>
          <TabsTrigger value="packages">
            <Package className="h-3.5 w-3.5" />
            套餐
          </TabsTrigger>
        </TabsList>

        {/* 服务 */}
        <TabsContent value="services" className="mt-3 min-h-0 overflow-y-auto">
          {visibleServices === 0 ? (
            totalServices === 0 ? (
              <EmptyHint
                message="暂无服务项目，前往"
                href="/services"
                cta="服务管理"
                suffix="创建"
              />
            ) : (
              <EmptyHint message="未找到匹配的服务" />
            )
          ) : (
            <div className="space-y-4">
              {catalog.serviceCategories.map((cat) => {
                const services = cat.services.filter((s) => matches(s.name));
                if (services.length === 0) return null;
                return (
                  <div key={cat.id}>
                    <div className="mb-2 text-label text-muted-foreground">
                      {cat.name}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {services.map((s) => (
                        <CatalogButton
                          key={s.id}
                          name={s.name}
                          sub={`${s.durationMin ?? "-"} 分钟`}
                          price={s.standardPrice}
                          onClick={() =>
                            addItem({
                              kind: "SERVICE",
                              refId: s.id,
                              name: s.name,
                              unitPriceCents: Math.round(s.standardPrice * 100),
                            })
                          }
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* 商品 */}
        <TabsContent value="products" className="mt-3 min-h-0 overflow-y-auto">
          {visibleProducts === 0 ? (
            totalProducts === 0 ? (
              <EmptyHint
                message="暂无商品，前往"
                href="/inventory"
                cta="库存管理"
                suffix="创建"
              />
            ) : (
              <EmptyHint message="未找到匹配的商品" />
            )
          ) : (
            <div className="space-y-4">
              {catalog.productCategories.map((cat) => {
                const products = cat.products.filter((p) => matches(p.name));
                if (products.length === 0) return null;
                return (
                  <div key={cat.id}>
                    <div className="mb-2 text-label text-muted-foreground">
                      {cat.name}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {products.map((p) => (
                        <CatalogButton
                          key={p.id}
                          name={p.name}
                          sub={[
                            p.brand,
                            p.skus.length > 0 ? `${p.skus.length} 个规格` : p.spec,
                            p.stock > 0 ? `库存 ${p.stock}` : "已售罄",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                          price={p.retailPrice}
                          disabled={p.stock <= 0}
                          onClick={() => {
                            // P0-4：有规格时先弹规格选择
                            if (p.skus.length > 0) {
                              setSkuProduct(p);
                              return;
                            }
                            addItem({
                              kind: "PRODUCT",
                              refId: p.id,
                              name: p.name,
                              unitPriceCents: Math.round(p.retailPrice * 100),
                              stock: p.stock,
                            });
                          }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* 套餐 */}
        <TabsContent value="packages" className="mt-3 min-h-0 overflow-y-auto">
          {catalog.packageTypes.length === 0 ? (
            <EmptyHint
              message="暂无在售套餐，前往"
              href="/packages"
              cta="套餐管理"
              suffix="创建"
            />
          ) : filteredPackages.length === 0 ? (
            <EmptyHint message="未找到匹配的套餐" />
          ) : (
            <div className="space-y-3">
              {filteredPackages.map((pt) => (
                  <button
                    key={pt.id}
                    onClick={() =>
                      addItem({
                        kind: "PACKAGE",
                        refId: pt.id,
                        name: pt.name,
                        unitPriceCents: Math.round(pt.price * 100),
                      })
                    }
                    className="w-full rounded-xl border border-border/60 bg-card p-3 text-left shadow-card transition-all hover:border-primary/40 hover:shadow-popover"
                  >
                    <div className="flex items-center justify-between">
                      <span className="truncate text-body font-medium">{pt.name}</span>
                      <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                        {pt.kind === "COUNT" ? "次卡" : "组合"}
                      </span>
                    </div>
                    <div className="mt-1.5 text-caption text-muted-foreground">
                      含 {pt.items.map((i) => `${i.name}×${i.quantity}`).join("、")}
                    </div>
                    <div className="tabular mt-2 text-body font-semibold text-primary-ink">
                      ¥{pt.price.toFixed(2)}
                      <span className="ml-1.5 text-caption font-normal text-muted-foreground">
                        / {pt.validMonths} 个月有效
                      </span>
                    </div>
                    {pt.items.some((i) => i.kind === "PRODUCT") && (
                      <div className="mt-1.5 text-[10px] text-muted-foreground">
                        含商品项：售出不扣库存，核销时扣
                      </div>
                    )}
                  </button>
                ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* P0-4：多规格商品选规格入车 */}
      <Dialog
        open={skuProduct !== null}
        onOpenChange={(v) => {
          if (!v) setSkuProduct(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>选择规格</DialogTitle>
          </DialogHeader>
          <p className="-mt-2 text-caption text-muted-foreground">{skuProduct?.name}</p>
          <div className="space-y-1.5">
            {skuProduct?.skus.map((s) => {
              const soldOut = s.stock <= 0;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={soldOut}
                  onClick={() => {
                    addItem({
                      kind: "PRODUCT",
                      refId: skuProduct.id,
                      name: skuProduct.name,
                      unitPriceCents: Math.round(s.retailPrice * 100),
                      stock: s.stock,
                      skuId: s.id,
                      skuName: s.name,
                    });
                    setSkuProduct(null);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-xl border border-border/60 bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40",
                    soldOut && "opacity-50"
                  )}
                >
                  <span className="text-body font-medium">{s.name}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-caption text-muted-foreground">
                      {soldOut ? "已售罄" : `库存 ${s.stock}`}
                    </span>
                    <span className="tabular text-body font-semibold text-primary-ink">
                      ¥{s.retailPrice.toFixed(2)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CatalogButton({
  name,
  sub,
  price,
  onClick,
  disabled,
}: {
  name: string;
  sub: string;
  price: number;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "rounded-xl border border-border/60 bg-card p-3 text-left shadow-card transition-all hover:border-primary/40 hover:shadow-popover",
        disabled && "opacity-50"
      )}
    >
      <div className="truncate text-body font-medium">{name}</div>
      <div className="mt-0.5 text-caption text-muted-foreground">{sub}</div>
      <div className="tabular mt-2 text-body font-semibold text-primary-ink">
        ¥{price.toFixed(2)}
      </div>
    </button>
  );
}

// 空态提示：带菜单名时，名称以品牌色文本按钮呈现并跳转对应管理页
function EmptyHint({
  message,
  href,
  cta,
  suffix,
}: {
  message: string;
  href?: string;
  cta?: string;
  suffix?: string;
}) {
  return (
    <div className="py-12 text-center text-caption text-muted-foreground">
      {message}
      {href && cta && (
        <Link
          href={href}
          className="rounded font-medium text-primary-ink underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          {cta}
        </Link>
      )}
      {suffix}
    </div>
  );
}
