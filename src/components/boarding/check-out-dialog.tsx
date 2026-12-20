"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { LogOut, Minus, Plus, Search, UserRound, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { DateField } from "@/components/ui/date-field";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  getCheckOutData,
  previewBoardingFee,
  checkOutBoarding,
} from "@/app/(app)/boarding/actions";
import { getPosCatalog, listPosStaff } from "@/app/(app)/pos/actions";
import type { BoardingView } from "@/app/(app)/boarding/actions";
import type { PosCatalog, PosStaff } from "@/app/(app)/pos/actions";
import type { OrderReceipt } from "@/lib/contract/orders";
import type { PreviewBoardingFeeData } from "@/lib/contract/boarding";
import { ReceiptDialog } from "@/components/orders/receipt-dialog";

const PAY_LABEL: Record<string, string> = {
  WECHAT: "微信",
  ALIPAY: "支付宝",
  CASH: "现金",
  BALANCE: "余额",
};

type ExtraLineDraft = {
  key: string;
  kind: "SERVICE" | "PRODUCT";
  refId: string;
  name: string;
  skuId?: string;
  skuName?: string | null;
  unitPriceCents: number;
  quantity: number;
  stock?: number;
  // 服务项销售员（员工名册 id；null = 老板，不参与提成）
  staffId?: string | null;
};

// 销售员选择中「老板」的哨兵值（实际提交存 null，表示不关联员工）
const BOSS_STAFF_VALUE = "__boss__";

type CatalogOption = {
  key: string;
  kind: "SERVICE" | "PRODUCT";
  refId: string;
  name: string;
  category: string;
  skuId?: string;
  skuName?: string | null;
  unitPriceCents: number;
  stock?: number;
};

export function CheckOutDialog({
  boarding,
  open,
  onOpenChange,
  onDone,
}: {
  boarding: BoardingView;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const [data, setData] = useState<{
    boardingId: string;
    boardingNo: string;
    memberName: string;
    memberBalanceCents: number;
    petName: string;
    cageCode: string;
    checkInAt: string;
    dailyRate: number;
    deposit: number;
  } | null>(null);
  const [checkOutAt, setCheckOutAt] = useState(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    return toLocalInput(d);
  });
  const [discount, setDiscount] = useState("");
  const [extraFee, setExtraFee] = useState("");
  const [cashMethod, setCashMethod] = useState<"WECHAT" | "ALIPAY" | "CASH" | "BALANCE">("WECHAT");
  const [preview, setPreview] = useState<PreviewBoardingFeeData | null>(null);
  const [pending, startTransition] = useTransition();

  // 离店合并结算：附加消费（洗护 / 美容 / 商品）
  const [catalog, setCatalog] = useState<PosCatalog | null>(null);
  const [staffList, setStaffList] = useState<PosStaff[]>([]);
  const [extraLines, setExtraLines] = useState<ExtraLineDraft[]>([]);
  const [pickKind, setPickKind] = useState<"SERVICE" | "PRODUCT">("SERVICE");
  const [pickQuery, setPickQuery] = useState("");

  // 结算完成后的电子小票
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const [receiptOrderId, setReceiptOrderId] = useState<string | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

  // 打开 / 切换寄养单时重置表单（渲染期调整状态，避免 effect 内同步 setState 引发级联渲染）
  const resetKey = `${open ? "1" : "0"}:${boarding.id}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setExtraLines([]);
    setPickQuery("");
    setDiscount("");
    setExtraFee("");
    setReceipt(null);
    setReceiptOrderId(null);
    setReceiptOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getCheckOutData(boarding.id).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setData(r.data);
        const defaultCheckOut = new Date();
        defaultCheckOut.setMinutes(0, 0, 0);
        setCheckOutAt(toLocalInput(defaultCheckOut));
      } else {
        toast.error(r.error);
        onOpenChange(false);
      }
    });
    getPosCatalog()
      .then((c) => {
        if (!cancelled) setCatalog(c);
      })
      .catch(() => {
        if (!cancelled) setCatalog(null);
      });
    listPosStaff()
      .then((s) => {
        if (!cancelled) setStaffList(s);
      })
      .catch(() => {
        if (!cancelled) setStaffList([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, boarding.id, onOpenChange]);

  // 可选的附加消费项（商品有规格时按规格拆成独立可选项）
  const options = useMemo<CatalogOption[]>(() => {
    if (!catalog) return [];
    const services = catalog.serviceCategories.flatMap((c) =>
      c.services.map((s) => ({
        key: `SERVICE:${s.id}`,
        kind: "SERVICE" as const,
        refId: s.id,
        name: s.name,
        category: c.name,
        unitPriceCents: Math.round(s.standardPrice * 100),
      }))
    );
    const products = catalog.productCategories.flatMap((c) =>
      c.products.flatMap((p) =>
        p.skus.length > 0
          ? p.skus.map((sk) => ({
              key: `PRODUCT:${p.id}:${sk.id}`,
              kind: "PRODUCT" as const,
              refId: p.id,
              name: `${p.name}（${sk.name}）`,
              category: c.name,
              skuId: sk.id,
              skuName: sk.name,
              unitPriceCents: Math.round(sk.retailPrice * 100),
              stock: sk.stock,
            }))
          : [
              {
                key: `PRODUCT:${p.id}`,
                kind: "PRODUCT" as const,
                refId: p.id,
                name: p.name,
                category: c.name,
                unitPriceCents: Math.round(p.retailPrice * 100),
                stock: p.stock,
              },
            ]
      )
    );
    return [...services, ...products];
  }, [catalog]);

  const filteredOptions = useMemo(() => {
    const q = pickQuery.trim().toLowerCase();
    return options.filter(
      (o) =>
        o.kind === pickKind &&
        (!q ||
          o.name.toLowerCase().includes(q) ||
          o.category.toLowerCase().includes(q))
    );
  }, [options, pickKind, pickQuery]);

  const addExtra = (opt: CatalogOption) => {
    if (opt.stock != null && opt.stock <= 0) return;
    setExtraLines((prev) => {
      const found = prev.find((l) => l.key === opt.key);
      if (found) {
        return prev.map((l) =>
          l.key === opt.key
            ? {
                ...l,
                quantity: Math.min(l.stock != null ? l.stock : 999, l.quantity + 1),
              }
            : l
        );
      }
      return [
        ...prev,
        {
          key: opt.key,
          kind: opt.kind,
          refId: opt.refId,
          name: opt.name,
          ...(opt.skuId ? { skuId: opt.skuId, skuName: opt.skuName ?? null } : {}),
          unitPriceCents: opt.unitPriceCents,
          quantity: 1,
          ...(opt.stock != null ? { stock: opt.stock } : {}),
        },
      ];
    });
  };

  const changeQty = (key: string, delta: number) => {
    setExtraLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              quantity: Math.max(
                1,
                Math.min(l.stock != null ? l.stock : 999, l.quantity + delta)
              ),
            }
          : l
      )
    );
  };

  const removeExtra = (key: string) => {
    setExtraLines((prev) => prev.filter((l) => l.key !== key));
  };

  // 设置服务项销售员（null = 老板，不参与提成）
  const setExtraStaff = (key: string, staffId: string | null) => {
    setExtraLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, staffId } : l))
    );
  };

  // 附加消费签名：数量 / 增删变化时重新预览（与后端同口径计价）
  const extraSig = extraLines.map((l) => `${l.key}*${l.quantity}`).join("|");

  // 实时计费预览（寄养 + 附加消费 + 押金抵充）
  useEffect(() => {
    if (!data) return;
    const d = new Date(checkOutAt);
    if (Number.isNaN(d.getTime())) return;
    const discountCents = Math.round(parseFloat(discount || "0") * 100);
    const extraCents = Math.round(parseFloat(extraFee || "0") * 100);
    let cancelled = false;
    const timer = setTimeout(async () => {
      const r = await previewBoardingFee({
        boardingId: data.boardingId,
        checkOutAt: d.toISOString(),
        discountCents: Number.isNaN(discountCents) ? 0 : discountCents,
        extraFeeCents: Number.isNaN(extraCents) ? 0 : extraCents,
        extraLines: extraLines.map((l) => ({
          kind: l.kind,
          refId: l.refId,
          quantity: l.quantity,
          ...(l.skuId ? { skuId: l.skuId } : {}),
          ...(l.kind === "SERVICE" ? { staffId: l.staffId ?? null } : {}),
        })),
      });
      if (!cancelled && r.ok) setPreview(r.data);
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, checkOutAt, discount, extraFee, extraSig]);

  const handleSubmit = () => {
    if (!data) return;
    const d = new Date(checkOutAt);
    if (Number.isNaN(d.getTime())) return toast.error("请选择离店时间");
    const discountCents = Math.round(parseFloat(discount || "0") * 100);
    const extraCents = Math.round(parseFloat(extraFee || "0") * 100);

    startTransition(async () => {
      const r = await checkOutBoarding({
        boardingId: data.boardingId,
        actualCheckOutAt: d.toISOString(),
        discountCents: Number.isNaN(discountCents) ? 0 : discountCents,
        extraFeeCents: Number.isNaN(extraCents) ? 0 : extraCents,
        cashMethod,
        extraLines: extraLines.map((l) => ({
          kind: l.kind,
          refId: l.refId,
          quantity: l.quantity,
          ...(l.skuId ? { skuId: l.skuId } : {}),
          ...(l.kind === "SERVICE" ? { staffId: l.staffId ?? null } : {}),
        })),
      });
      if (r.ok) {
        if (r.data.receipt) {
          // 已合并结算：弹出包含寄养 + 附加消费的完整小票
          setReceipt(r.data.receipt);
          setReceiptOrderId(r.data.orderId);
          setReceiptOpen(true);
        } else {
          toast.success("已离店结算，笼位已释放");
          onDone();
        }
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="md">
          {data && (
            <>
              <DialogHeader>
                <DialogTitle hint="可选择洗护 / 美容 / 商品一起结算：寄养费与附加消费合并为一张订单、一张小票">
                  离店结算
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                <p className="text-caption text-muted-foreground">
                  {data.boardingNo} · {data.petName}（{data.memberName}）· {data.cageCode}
                </p>
                {/* 计费明细 */}
                <div className="rounded-xl bg-secondary/60 p-3">
                  <div className="space-y-1.5 text-caption">
                    <PreviewRow label="入住时间" value={formatDateTime(data.checkInAt)} />
                    <div>
                      <Label>离店时间</Label>
                      <DateField
                        type="datetime-local"
                        value={checkOutAt}
                        onChange={setCheckOutAt}
                        clearable
                      />
                    </div>
                    <div>
                      <Label>补付方式</Label>
                      <SelectField
                        value={cashMethod}
                        onValueChange={(v) => setCashMethod(v as typeof cashMethod)}
                        options={(["WECHAT", "ALIPAY", "CASH", "BALANCE"] as const).map((m) => ({
                          value: m,
                          label:
                            m === "BALANCE" && data.memberBalanceCents > 0
                              ? `${PAY_LABEL[m]}（余额 ¥${(data.memberBalanceCents / 100).toFixed(2)}）`
                              : PAY_LABEL[m],
                        }))}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>手动优惠（元）</Label>
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={1}
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                      placeholder="0"
                      className="tabular"
                    />
                  </div>
                  <div>
                    <Label>加收服务费（元）</Label>
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={1}
                      value={extraFee}
                      onChange={(e) => setExtraFee(e.target.value)}
                      placeholder="0"
                      className="tabular"
                    />
                  </div>
                </div>

                {/* 附加消费：洗护 / 美容 / 商品 */}
                <div className="rounded-xl border border-border/60 bg-card p-3">
                  <span className="text-body font-medium">附加消费（选填）</span>

                  {extraLines.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {extraLines.map((l) => (
                        <div
                          key={l.key}
                          className="rounded-lg bg-secondary/60 px-2.5 py-1.5"
                        >
                          <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-body">{l.name}</div>
                              <div className="tabular text-caption text-muted-foreground">
                                ¥{(l.unitPriceCents / 100).toFixed(2)}
                              </div>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => changeQty(l.key, -1)}
                                className="flex h-6 w-6 items-center justify-center rounded-md border border-border/60 hover:bg-card"
                                aria-label="减少数量"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="tabular w-6 text-center text-body">{l.quantity}</span>
                              <button
                                type="button"
                                onClick={() => changeQty(l.key, 1)}
                                className="flex h-6 w-6 items-center justify-center rounded-md border border-border/60 hover:bg-card"
                                aria-label="增加数量"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeExtra(l.key)}
                              className="rounded p-1 text-muted-foreground hover:text-destructive"
                              aria-label="移除"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {/* 服务项销售员（与收银台同口径，用于提成统计；默认老板） */}
                          {l.kind === "SERVICE" && (
                            <div className="mt-1.5 flex items-center gap-1.5 border-t border-border/50 pt-1.5">
                              <UserRound className="h-3 w-3 shrink-0 text-muted-foreground" />
                              <span className="shrink-0 text-caption text-muted-foreground">
                                销售员
                              </span>
                              <SelectField
                                size="sm"
                                className="min-w-0 flex-1 text-caption"
                                value={l.staffId ?? BOSS_STAFF_VALUE}
                                placeholder="老板"
                                onValueChange={(v) =>
                                  setExtraStaff(
                                    l.key,
                                    !v || v === BOSS_STAFF_VALUE ? null : v
                                  )
                                }
                                options={[
                                  { value: BOSS_STAFF_VALUE, label: "老板" },
                                  ...staffList.map((s) => ({
                                    value: s.id,
                                    label: s.position
                                      ? `${s.name}（${s.position}）`
                                      : s.name,
                                  })),
                                ]}
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPickKind("SERVICE")}
                      className={cn(
                        "rounded-md px-2 py-1 text-caption",
                        pickKind === "SERVICE"
                          ? "bg-primary-soft font-medium text-primary"
                          : "text-muted-foreground hover:bg-secondary"
                      )}
                    >
                      服务
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickKind("PRODUCT")}
                      className={cn(
                        "rounded-md px-2 py-1 text-caption",
                        pickKind === "PRODUCT"
                          ? "bg-primary-soft font-medium text-primary"
                          : "text-muted-foreground hover:bg-secondary"
                      )}
                    >
                      商品
                    </button>
                    <div className="relative min-w-0 flex-1">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                      <input
                        type="text"
                        value={pickQuery}
                        onChange={(e) => setPickQuery(e.target.value)}
                        placeholder={pickKind === "SERVICE" ? "搜索服务" : "搜索商品"}
                        className="h-7 w-full rounded-md border border-input bg-card pl-7 pr-2 text-caption outline-none placeholder:text-muted-foreground focus:border-primary"
                      />
                    </div>
                  </div>

                  <div className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto pr-1">
                    {filteredOptions.length === 0 ? (
                      <div className="px-2 py-2 text-caption text-muted-foreground">
                        {catalog ? "没有匹配的项目" : "目录加载中…"}
                      </div>
                    ) : (
                      filteredOptions.map((opt) => {
                        const out = opt.stock != null && opt.stock <= 0;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={out}
                            onClick={() => addExtra(opt)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-body">{opt.name}</span>
                              <span className="block truncate text-caption text-muted-foreground">
                                {opt.category}
                                {opt.stock != null ? ` · 库存 ${opt.stock}` : ""}
                              </span>
                            </span>
                            <span className="tabular shrink-0 text-caption text-muted-foreground">
                              ¥{(opt.unitPriceCents / 100).toFixed(2)} ＋
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                {preview && (
                  <div className="space-y-1.5 rounded-xl border border-border/60 bg-card p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-caption text-muted-foreground">
                        寄养费用（{preview.days} 天，含附加费 / 减免）
                      </span>
                      <span className="tabular text-body font-medium">
                        ¥{(preview.boardingTotalCents / 100).toFixed(2)}
                      </span>
                    </div>
                    {preview.boardingMemberDiscountCents > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-caption text-muted-foreground">已享会员寄养折扣</span>
                        <span className="tabular text-body font-medium text-success">
                          -¥{(preview.boardingMemberDiscountCents / 100).toFixed(2)}
                        </span>
                      </div>
                    )}
                    {preview.extraLines.length > 0 && (
                      <>
                        <div className="my-1 border-t border-border/60" />
                        {preview.extraLines.map((l, idx) => (
                          <div key={`${l.kind}-${l.refId}-${l.skuId ?? ""}-${idx}`} className="flex items-center justify-between">
                            <span className="min-w-0 truncate text-caption text-muted-foreground">
                              {l.name} × {l.quantity}
                            </span>
                            <span className="tabular shrink-0 text-body">
                              ¥{(l.subtotalCents / 100).toFixed(2)}
                            </span>
                          </div>
                        ))}
                        {preview.extraMemberDiscountCents > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-caption text-muted-foreground">附加消费会员优惠</span>
                            <span className="tabular text-caption font-medium text-success">
                              -¥{(preview.extraMemberDiscountCents / 100).toFixed(2)}
                            </span>
                          </div>
                        )}
                      </>
                    )}
                    <div className="my-1 border-t border-border/60" />
                    <div className="flex items-center justify-between">
                      <span className="text-caption text-muted-foreground">合计</span>
                      <span className="tabular text-body font-medium">
                        ¥{(preview.totalCents / 100).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-caption text-muted-foreground">押金抵充</span>
                      <span className="tabular text-body font-medium text-success">
                        -¥{(preview.depositUsedCents / 100).toFixed(2)}
                      </span>
                    </div>
                    {preview.balanceRefundCents > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-caption text-muted-foreground">押金多退（退回余额）</span>
                        <span className="tabular text-body font-medium text-info">
                          +¥{(preview.balanceRefundCents / 100).toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div className="my-1 border-t border-border/60" />
                    <div className="flex items-center justify-between">
                      <span className="text-body font-medium">需补付</span>
                      <span
                        className={cn(
                          "tabular text-title font-semibold",
                          preview.payableCents > 0 ? "text-primary" : "text-success"
                        )}
                      >
                        {preview.payableCents > 0
                          ? `¥${(preview.payableCents / 100).toFixed(2)}`
                          : "已结清"}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" onClick={() => onOpenChange(false)}>
                    <X className="h-4 w-4" />
                    取消
                  </Button>
                  <Button onClick={handleSubmit} disabled={pending || !preview}>
                    <LogOut className="h-4 w-4" />
                    {pending ? "结算中…" : "确认离店结算"}
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ReceiptDialog
        open={receiptOpen}
        receipt={receipt}
        orderId={receiptOrderId}
        onOpenChange={setReceiptOpen}
        onClosed={() => {
          setReceiptOpen(false);
          setReceipt(null);
          setReceiptOrderId(null);
          onDone();
        }}
      />
    </>
  );
}

function PreviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
