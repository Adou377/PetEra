"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Search, Scissors, Boxes, Package, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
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

export type PosCatalogService = {
  id: string;
  name: string;
  standardPrice: number;
  durationMin: number | null;
};

export type PosCatalogPackage = {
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
};

export type PosCatalog = {
  serviceCategories: {
    id: string;
    name: string;
    services: PosCatalogService[];
  }[];
  productCategories: {
    id: string;
    name: string;
    products: PosCatalogProduct[];
  }[];
  packageTypes: PosCatalogPackage[];
};

/** 搜索结果命中分级：0 名称前缀 > 1 名称包含 > 2 仅辅助字段（品牌/规格/SKU/所含项目）命中 */
type SearchRank = 0 | 1 | 2;

type SearchEntry =
  | { kind: "service"; key: string; rank: SearchRank; service: PosCatalogService }
  | { kind: "product"; key: string; rank: SearchRank; product: PosCatalogProduct }
  | {
      kind: "package";
      key: string;
      rank: SearchRank;
      pkg: PosCatalogPackage;
      /** 仅所含项目命中时记录命中的项目名，用于卡片来源提示 */
      itemHit: string | null;
    };

// 跨类型搜索命中计算（纯函数，交由 React Compiler 自动记忆化）
function buildSearch(catalog: PosCatalog, q: string) {
  const contains = (text: string | null | undefined) =>
    !!text && text.toLowerCase().includes(q);
  const rankOf = (name: string): SearchRank => {
    const lower = name.toLowerCase();
    return lower.startsWith(q) ? 0 : lower.includes(q) ? 1 : 2;
  };
  // 同级保持目录原有顺序（Array.sort 稳定）
  const byRank = <T extends { rank: number }>(list: T[]) =>
    list.sort((a, b) => a.rank - b.rank);

  const services: SearchEntry[] = [];
  for (const cat of catalog.serviceCategories) {
    for (const s of cat.services) {
      if (!contains(s.name)) continue;
      services.push({ kind: "service", key: `service:${s.id}`, rank: rankOf(s.name), service: s });
    }
  }
  const products: SearchEntry[] = [];
  for (const cat of catalog.productCategories) {
    for (const p of cat.products) {
      const nameHit = contains(p.name);
      const auxHit =
        contains(p.brand) || contains(p.spec) || p.skus.some((k) => contains(k.name));
      if (!nameHit && !auxHit) continue;
      products.push({
        kind: "product",
        key: `product:${p.id}`,
        rank: nameHit ? rankOf(p.name) : 2,
        product: p,
      });
    }
  }
  const packages: SearchEntry[] = [];
  for (const pt of catalog.packageTypes) {
    const nameHit = contains(pt.name);
    const itemHit = nameHit ? null : pt.items.find((i) => contains(i.name))?.name ?? null;
    if (!nameHit && !itemHit) continue;
    packages.push({
      kind: "package",
      key: `package:${pt.id}`,
      rank: nameHit ? rankOf(pt.name) : 2,
      pkg: pt,
      itemHit,
    });
  }
  const entries = [...byRank(services), ...byRank(products), ...byRank(packages)];
  return {
    services: entries.filter((e) => e.kind === "service"),
    products: entries.filter((e) => e.kind === "product"),
    packages: entries.filter((e) => e.kind === "package"),
    entries,
  };
}

// 方向键在结果网格中的移动：左右按阅读序 ±1（跨行、跨组连续）；
// 上下按整行移动（双列组 ±2、套餐单列组 ±1），到达组首/组尾行时跳入相邻组
function moveSelection(
  s: number,
  key: string,
  counts: { services: number; products: number; packages: number }
): number {
  const n = counts.services + counts.products + counts.packages;
  if (key === "ArrowLeft") return Math.max(s - 1, 0);
  if (key === "ArrowRight") return Math.min(s + 1, n - 1);
  const groups = [
    { start: 0, end: counts.services - 1, cols: 2 },
    { start: counts.services, end: counts.services + counts.products - 1, cols: 2 },
    { start: counts.services + counts.products, end: n - 1, cols: 1 },
  ].filter((g) => g.start <= g.end);
  const gi = groups.findIndex((g) => s >= g.start && s <= g.end);
  const g = groups[gi];
  if (key === "ArrowUp") {
    if (s - g.cols >= g.start) return s - g.cols;
    return gi > 0 ? groups[gi - 1].end : s;
  }
  if (s + g.cols <= g.end) return s + g.cols;
  return gi < groups.length - 1 ? groups[gi + 1].start : s;
}

// 收银台目录：浏览模式（服务/商品/套餐三页签）+ 搜索模式（跨页签分组结果，支持键盘导航）
export function Catalog({ catalog }: { catalog: PosCatalog }) {
  const addItem = usePosCart((s) => s.addItem);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState("services");
  // 键盘方向键在当前搜索结果网格中的选中下标（对应 entries 顺序）
  const [selected, setSelected] = useState<number | null>(null);
  // P0-4：多规格商品需先选规格再入车
  const [skuProduct, setSkuProduct] = useState<PosCatalogProduct | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const searchMode = q !== "";
  const matches = (name: string) => !q || name.toLowerCase().includes(q);

  const clearQuery = () => {
    setQuery("");
    setSelected(null);
  };

  // 入车动作：浏览模式与搜索结果共用，行为完全一致
  const addService = (s: PosCatalogService) =>
    addItem({
      kind: "SERVICE",
      refId: s.id,
      name: s.name,
      unitPriceCents: Math.round(s.standardPrice * 100),
    });
  const clickProduct = (p: PosCatalogProduct) => {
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
  };
  const addPackage = (pt: PosCatalogPackage) =>
    addItem({
      kind: "PACKAGE",
      refId: pt.id,
      name: pt.name,
      unitPriceCents: Math.round(pt.price * 100),
    });

  // 跨类型搜索：与 Tabs 解绑，服务按名称、商品按名称/品牌/规格/SKU、套餐按名称/所含项目
  const search = searchMode ? buildSearch(catalog, q) : null;

  // 选中项滚动到可视区域
  const resultsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected === null) return;
    resultsRef.current
      ?.querySelector('[data-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const activateEntry = (entry: SearchEntry | undefined) => {
    if (!entry) return;
    if (entry.kind === "service") addService(entry.service);
    else if (entry.kind === "product") {
      if (entry.product.stock <= 0) return;
      clickProduct(entry.product);
    } else addPackage(entry.pkg);
  };

  // 搜索框键盘导航：↑↓←→ 网格选中结果、回车入车（Esc 由目录区域统一处理）
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!search) return;
    const n = search.entries.length;
    const isArrow =
      e.key === "ArrowDown" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight";
    if (isArrow) {
      e.preventDefault();
      if (n === 0) return;
      setSelected((s) =>
        s === null
          ? e.key === "ArrowUp" || e.key === "ArrowLeft"
            ? n - 1
            : 0
          : moveSelection(s, e.key, {
              services: search.services.length,
              products: search.products.length,
              packages: search.packages.length,
            })
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (selected !== null) activateEntry(search.entries[selected]);
    }
  };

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

  // 搜索结果分组在 entries 中的下标偏移（分组顺序与页签一致：服务 → 商品 → 套餐）
  const prodOffset = search ? search.services.length : 0;
  const pkgOffset = search ? search.services.length + search.products.length : 0;

  const summaryParts: string[] = [];
  if (search && search.services.length > 0) summaryParts.push(`${search.services.length} 个服务`);
  if (search && search.products.length > 0) summaryParts.push(`${search.products.length} 个商品`);
  if (search && search.packages.length > 0) summaryParts.push(`${search.packages.length} 个套餐`);

  return (
    <div
      className="flex h-full flex-col"
      onKeyDown={(e) => {
        // 目录区域内任意焦点处按 Esc：退出搜索模式并清空，焦点回搜索框
        if (e.key === "Escape" && searchMode) {
          e.preventDefault();
          clearQuery();
          searchInputRef.current?.focus();
        }
      }}
    >
      <div className="relative mb-3 shrink-0">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchInputRef}
          placeholder="搜索服务 / 商品 / 套餐"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(null);
          }}
          onKeyDown={handleSearchKeyDown}
          className="pl-9 pr-9"
          aria-label="搜索服务、商品与套餐"
        />
        {query !== "" && (
          <Button
            variant="text"
            size="md" iconOnly
            title="清除搜索"
            onClick={clearQuery}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {/* 浏览层与搜索层常驻 DOM，交叉淡入淡出切换（搜索模式完全隐藏页签栏） */}
      <div className="relative min-h-0 flex-1">
        <div
          className={cn(
            "absolute inset-0 flex flex-col transition-[opacity,transform] duration-200 ease-out",
            searchMode && "pointer-events-none translate-y-1 opacity-0"
          )}
          inert={searchMode}
        >
          <Tabs value={activeTab} onValueChange={setActiveTab} className="min-h-0 flex-1">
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
                              onClick={() => addService(s)}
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
                              onClick={() => clickProduct(p)}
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
                    <PackageCard key={pt.id} pt={pt} onClick={() => addPackage(pt)} />
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>
        </div>

        {/* 搜索层：跨类型分组结果（空分组不渲染） */}
        <div
          className={cn(
            "absolute inset-0 flex flex-col transition-[opacity,transform] duration-200 ease-out",
            searchMode ? "opacity-100" : "pointer-events-none translate-y-1 opacity-0"
          )}
          inert={!searchMode}
        >
          {search && (
            <>
              {search.entries.length > 0 ? (
                <div className="mb-2 shrink-0 text-caption text-muted-foreground">
                  找到 {summaryParts.join(" · ")}
                </div>
              ) : (
                <div className="mb-2 shrink-0 text-caption text-muted-foreground">
                  未找到与「{query.trim()}」相关的服务、商品或套餐
                </div>
              )}
              <div ref={resultsRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                {search.services.length > 0 && (
                  <div>
                    <GroupTitle
                      icon={<Scissors className="h-3.5 w-3.5" />}
                      label="服务"
                      count={search.services.length}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      {search.services.map((e, i) => (
                        <CatalogButton
                          key={e.key}
                          name={<Highlight text={e.service.name} q={q} />}
                          sub={`${e.service.durationMin ?? "-"} 分钟`}
                          price={e.service.standardPrice}
                          selected={selected === i}
                          onHover={() => setSelected(i)}
                          onClick={() => addService(e.service)}
                        />
                      ))}
                    </div>
                  </div>
                )}
                {search.products.length > 0 && (
                  <div>
                    <GroupTitle
                      icon={<Boxes className="h-3.5 w-3.5" />}
                      label="商品"
                      count={search.products.length}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      {search.products.map((e, i) => {
                        const p = e.product;
                        return (
                          <CatalogButton
                            key={e.key}
                            name={<Highlight text={p.name} q={q} />}
                            sub={[
                              p.brand,
                              p.skus.length > 0 ? `${p.skus.length} 个规格` : p.spec,
                              p.stock > 0 ? `库存 ${p.stock}` : "已售罄",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            price={p.retailPrice}
                            disabled={p.stock <= 0}
                            selected={selected === prodOffset + i}
                            onHover={() => setSelected(prodOffset + i)}
                            onClick={() => clickProduct(p)}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
                {search.packages.length > 0 && (
                  <div>
                    <GroupTitle
                      icon={<Package className="h-3.5 w-3.5" />}
                      label="套餐"
                      count={search.packages.length}
                    />
                    <div className="space-y-3">
                      {search.packages.map((e, i) => (
                        <PackageCard
                          key={e.key}
                          pt={e.pkg}
                          q={q}
                          hitHint={e.itemHit}
                          selected={selected === pkgOffset + i}
                          onHover={() => setSelected(pkgOffset + i)}
                          onClick={() => addPackage(e.pkg)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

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
                <Button variant="text" size="md" bareContent pressFeedback={false}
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
                </Button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function GroupTitle({
  icon,
  label,
  count,
}: {
  icon: ReactNode;
  label: string;
  count: number;
}) {
  return (
    <div className="mb-2 flex items-center gap-1.5 text-label text-muted-foreground">
      {icon}
      {label}
      <span className="tabular">({count})</span>
    </div>
  );
}

// 命中子串以主题色加粗呈现（q 为空时原样输出）
function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const out: ReactNode[] = [];
  let from = 0;
  let k = 0;
  let idx = lower.indexOf(q, from);
  while (idx !== -1) {
    if (idx > from) out.push(text.slice(from, idx));
    out.push(
      <mark key={k++} className="bg-transparent text-primary-ink">
        {text.slice(idx, idx + q.length)}
      </mark>
    );
    from = idx + q.length;
    idx = lower.indexOf(q, from);
  }
  if (from < text.length) out.push(text.slice(from));
  return <>{out}</>;
}

function CatalogButton({
  name,
  sub,
  price,
  onClick,
  disabled,
  selected,
  onHover,
}: {
  name: ReactNode;
  sub: string;
  price: number;
  onClick: () => void;
  disabled?: boolean;
  selected?: boolean;
  onHover?: () => void;
}) {
  return (
    <Button variant="text" size="md" bareContent pressFeedback={false}
      onClick={onClick}
      onMouseEnter={onHover}
      disabled={disabled}
      data-selected={selected ? "true" : undefined}
      className={cn(
        "rounded-xl border bg-card p-3 text-left shadow-card transition-all hover:border-primary/40 hover:shadow-popover",
        selected ? "border-primary/60 ring-2 ring-primary/25" : "border-border/60",
        disabled && "opacity-50"
      )}
    >
      <div className="truncate text-body font-medium">{name}</div>
      <div className="mt-0.5 text-caption text-muted-foreground">{sub}</div>
      <div className="tabular mt-2 text-body font-semibold text-primary-ink">
        ¥{price.toFixed(2)}
      </div>
    </Button>
  );
}

function PackageCard({
  pt,
  q = "",
  hitHint,
  onClick,
  selected,
  onHover,
}: {
  pt: PosCatalogPackage;
  q?: string;
  hitHint?: string | null;
  onClick: () => void;
  selected?: boolean;
  onHover?: () => void;
}) {
  return (
    <Button variant="text" size="md" bareContent pressFeedback={false}
      onClick={onClick}
      onMouseEnter={onHover}
      data-selected={selected ? "true" : undefined}
      className={cn(
        "w-full rounded-xl border bg-card p-3 text-left shadow-card transition-all hover:border-primary/40 hover:shadow-popover",
        selected ? "border-primary/60 ring-2 ring-primary/25" : "border-border/60"
      )}
    >
      <div className="flex items-center justify-between">
        <span className="truncate text-body font-medium">
          <Highlight text={pt.name} q={q} />
        </span>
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
      {hitHint && (
        <div className="mt-1.5 text-[10px] text-muted-foreground">
          含「{hitHint}」相关项目
        </div>
      )}
    </Button>
  );
}

// 空态提示：带菜单名时，名称以品牌色下划线链接呈现并跳转对应管理页（与系统设置内联跳转链接同款）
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
        <Button
          variant="link"
          size="sm"
          className="h-auto px-0 text-caption font-medium underline underline-offset-2"
          render={<Link href={href} />}
        >
          {cta}
        </Button>
      )}
      {suffix}
    </div>
  );
}
