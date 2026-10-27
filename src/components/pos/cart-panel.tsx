"use client";

import { useEffect, useState } from "react";
import { User, Plus, Minus, X, Package, Search, BadgePercent, Check, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { usePosCart } from "@/stores/pos-cart";
import { searchMembers, getMemberPackages } from "@/app/(app)/pos/actions";
import { deriveLevel } from "@/lib/member-level";
import type { PosMember, PosPackage } from "@/app/(app)/pos/actions";

const KIND_LABEL: Record<string, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
  BOARDING_FEE: "寄养",
  PACKAGE_REDEMPTION: "核销",
  PACKAGE: "套餐",
};

export function CartPanel({ discountAllowed = false }: { discountAllowed?: boolean }) {
  const { items, member, increment, decrement, removeItem, setLineManualDiscount } =
    usePosCart();
  const pendingOrderNo = usePosCart((s) => s.pendingOrderNo);
  const clearPendingOrder = usePosCart((s) => s.clearPendingOrder);

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-title">已选清单</h2>
        <span className="text-caption text-muted-foreground">
          {items.length} 项
        </span>
      </div>

      {pendingOrderNo && (
        <div className="mb-2 flex items-center justify-between rounded-lg bg-warning/10 px-3 py-2 text-caption text-warning">
          <span>
            载入待结算订单 <span className="tabular font-medium">{pendingOrderNo}</span>
          </span>
          <button
            onClick={clearPendingOrder}
            className="text-warning/70 hover:text-warning"
            title="取消载入"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <MemberPicker />

      <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pb-2">
        {items.length === 0 ? (
          <EmptyCart />
        ) : (
          items.map((item) => {
            const rate = item.manualDiscount ?? item.discount;
            const canEditDiscount =
              discountAllowed &&
              !pendingOrderNo &&
              (item.kind === "SERVICE" || item.kind === "PRODUCT");
            return (
            <div
              key={item.lineId}
              className="rounded-xl border border-border/60 bg-card p-3 shadow-card"
            >
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                      {KIND_LABEL[item.kind]}
                    </span>
                    <span className="truncate text-body font-medium">
                      {item.name}
                    </span>
                    {item.skuName && (
                      <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {item.skuName}
                      </span>
                    )}
                    {item.manualDiscount != null && (
                      <span className="rounded-md bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                        手动 {(item.manualDiscount * 10).toFixed(1).replace(/\.0$/, "")}折
                      </span>
                    )}
                  </div>
                  <div className="tabular mt-0.5 text-caption text-muted-foreground">
                    {rate < 1 && (
                      <span className="text-muted-foreground line-through">
                        ¥{(item.unitPriceCents / 100).toFixed(2)}
                      </span>
                    )}{" "}
                    ¥{((item.unitPriceCents * rate) / 100).toFixed(2)}
                    {item.kind === "PACKAGE_REDEMPTION" && " · 套餐划次"}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  {canEditDiscount && (
                    <LineDiscountButton
                      rate={item.manualDiscount ?? null}
                      onApply={(r) => setLineManualDiscount(item.lineId, r)}
                    />
                  )}
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={() => decrement(item.lineId)}
                  >
                    <Minus className="h-3 w-3" />
                  </Button>
                  <span className="tabular w-6 text-center text-body">
                    {item.quantity}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={() => increment(item.lineId)}
                    disabled={
                      item.stock != null && item.quantity >= item.stock
                    }
                  >
                    <Plus className="h-3 w-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="text-destructive"
                    onClick={() => removeItem(item.lineId)}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            </div>
            );
          })
        )}
      </div>

      {member && (
        <PackageRedeem key={member.id} memberId={member.id} />
      )}
    </div>
  );
}

function EmptyCart() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-12">
      <div className="text-3xl">🧾</div>
      <p className="mt-2 text-caption text-muted-foreground">
        从左侧添加服务或商品开始开单
      </p>
    </div>
  );
}

// 单行手动折扣：输入“折”（如 8.5 = 85 折），提交后覆盖会员折扣；恢复则回到会员折扣
function LineDiscountButton({
  rate,
  onApply,
}: {
  rate: number | null;
  onApply: (rate: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  const toText = (r: number) =>
    (r * 10).toFixed(1).replace(/\.0$/, "");

  if (!open) {
    return (
      <Button
        variant={rate != null ? "default" : "outline"}
        size="icon-xs"
        title="手动折扣"
        onClick={() => {
          setText(rate != null ? toText(rate) : "");
          setOpen(true);
        }}
      >
        <BadgePercent className="h-3 w-3" />
      </Button>
    );
  }

  const submit = () => {
    const zhe = Number(text);
    if (!(zhe > 0 && zhe <= 10)) return; // 非法输入静默忽略
    // 保留 3 位小数（如 8.88 折 → 0.888）
    onApply(Math.round((zhe / 10) * 1000) / 1000);
    setOpen(false);
  };

  return (
    <div className="flex items-center gap-1">
      <Input
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") setOpen(false);
        }}
        className="h-7 w-14 px-1 text-center text-caption tabular"
        placeholder="折"
        inputMode="decimal"
      />
      <Button variant="outline" size="icon-xs" title="应用折扣" onClick={submit}>
        <Check className="h-3 w-3" />
      </Button>
      {rate != null && (
        <Button
          variant="ghost"
          size="icon-xs"
          title="恢复会员折扣"
          onClick={() => {
            onApply(null);
            setOpen(false);
          }}
        >
          <Undo2 className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}

function MemberPicker() {
  const member = usePosCart((s) => s.member);
  const setMember = usePosCart((s) => s.setMember);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PosMember[]>([]);
  const [searched, setSearched] = useState(false);

  // 搜索会员（防抖）；搜索中 = 查询非空且尚未返回结果（区别于"无匹配"）
  const searching =
    query.trim().length > 0 && !searched && results.length === 0;
  useEffect(() => {
    if (!query.trim()) return;
    const timer = setTimeout(async () => {
      try {
        const r = await searchMembers(query.trim());
        setResults(r);
      } catch {
        setResults([]);
      } finally {
        setSearched(true);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="rounded-xl border border-border/60 bg-card p-3 shadow-card">
      {member ? (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-soft text-primary">
            <User className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-body font-semibold">
                {member.name}
              </span>
              <Badge
                variant="secondary"
                className="rounded-md px-2 py-0.5 text-[11px]"
              >
                {deriveLevel(member.growthValue).label}
              </Badge>
            </div>
            <div className="text-caption text-muted-foreground">
              {member.phone} · 余额 ¥{member.balance.toFixed(2)}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setMember(null)}
            title="移除会员"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="选择会员（可散客开单）"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!e.target.value.trim()) {
                  setResults([]);
                  setSearched(false);
                }
              }}
              className="h-8 pl-8 text-sm"
            />
          </div>
          {results.length > 0 && (
            <div className="mt-2 space-y-1">
              {results.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    setMember(m);
                    setQuery("");
                    setResults([]);
                    setSearched(false);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-secondary"
                >
                  <div>
                    <div className="text-body">{m.name}</div>
                    <div className="text-caption text-muted-foreground">
                      {m.phone}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Badge
                      variant="secondary"
                      className="rounded-md px-2 py-0.5 text-[11px]"
                    >
                      {deriveLevel(m.growthValue).label}
                    </Badge>
                    <span className="tabular text-caption text-muted-foreground">
                      余额 ¥{m.balance.toFixed(2)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
          {searching && (
            <div className="mt-2 text-caption text-muted-foreground">
              搜索中…
            </div>
          )}
          {searched && results.length === 0 && (
            <div className="mt-2 text-caption text-muted-foreground">
              没有匹配的会员
            </div>
          )}
        </>
      )}
    </div>
  );
}

// 套餐核销：会员已购套餐，可划扣次数
function PackageRedeem({ memberId }: { memberId: string }) {
  const addItem = usePosCart((s) => s.addItem);
  const hasRedemptionItem = usePosCart((s) =>
    s.items.some((i) => i.kind === "PACKAGE_REDEMPTION")
  );
  const [packages, setPackages] = useState<PosPackage[] | null>(null);

  useEffect(() => {
    getMemberPackages(memberId)
      .then(setPackages)
      .catch(() => setPackages([]));
  }, [memberId]);

  return (
    <div className="rounded-xl border border-border/60 bg-card p-3 shadow-card">
      <div className="flex items-center gap-1.5 text-label text-muted-foreground">
        <Package className="h-3.5 w-3.5" />
        套餐核销
      </div>
      <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
        {packages === null ? (
          <div className="text-caption text-muted-foreground">加载中…</div>
        ) : packages.length === 0 ? (
          <div className="text-caption text-muted-foreground">
            该会员暂无可用套餐
          </div>
        ) : (
          packages.map((pkg) => (
            <div
              key={pkg.id}
              className="rounded-lg bg-secondary/60 p-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-body font-medium">{pkg.name}</span>
                <span className="text-caption text-muted-foreground">
                  {new Date(pkg.expiresAt).toLocaleDateString("zh-CN")} 到期
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {pkg.items.map(
                  (item) =>
                    item.remaining > 0 && (
                      <button
                        key={`${item.kind}:${item.name}`}
                        onClick={() =>
                          addItem({
                            kind: "PACKAGE_REDEMPTION",
                            refId: pkg.id,
                            name: `${pkg.name} · ${item.name}`,
                            unitPriceCents: 0,
                            redeemKind: item.kind,
                            stock: item.remaining,
                          })
                        }
                        className="rounded-md border border-border/70 px-2 py-1 text-caption hover:border-primary/50 hover:bg-primary-soft"
                      >
                        {item.name} 余 {item.remaining}
                      </button>
                    )
                )}
              </div>
            </div>
          ))
        )}
      </div>
      {hasRedemptionItem && (
        <p className="mt-2 text-caption text-muted-foreground">
          核销条目不收费，结算时自动划扣套餐次数
        </p>
      )}
    </div>
  );
}
