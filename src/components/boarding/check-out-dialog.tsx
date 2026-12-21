"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import {
  Boxes,
  LogOut,
  Minus,
  Package,
  Plus,
  Scissors,
  Search,
  Ticket,
  UserRound,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogSplit,
  DialogSplitAside,
  DialogSplitMain,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { DateField } from "@/components/ui/date-field";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  getCheckOutData,
  previewBoardingFee,
  checkOutBoarding,
} from "@/app/(app)/boarding/actions";
import {
  getMemberPackages,
  getPosCatalog,
  listPosStaff,
} from "@/app/(app)/pos/actions";
import type { BoardingView } from "@/app/(app)/boarding/actions";
import type { PosCatalog, PosPackage, PosStaff } from "@/app/(app)/pos/actions";
import type { OrderReceipt } from "@/lib/contract/orders";
import type {
  BoardingExtraKind,
  PreviewBoardingFeeData,
} from "@/lib/contract/boarding";
import { ReceiptDialog } from "@/components/orders/receipt-dialog";

const PAY_LABEL: Record<string, string> = {
  WECHAT: "微信",
  ALIPAY: "支付宝",
  CASH: "现金",
  BALANCE: "余额",
};

const KIND_LABEL: Record<BoardingExtraKind, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
  PACKAGE: "套餐",
  PACKAGE_REDEMPTION: "核销",
};

type PickTab = BoardingExtraKind;

type ExtraLineDraft = {
  key: string;
  kind: BoardingExtraKind;
  refId: string;
  name: string;
  skuId?: string;
  skuName?: string | null;
  redeemKind?: "SERVICE" | "PRODUCT";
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
    memberId: string;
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

  // 离店合并结算：附加消费（服务 / 商品 / 套餐购买 / 套餐核销，与收银台一致）
  const [catalog, setCatalog] = useState<PosCatalog | null>(null);
  const [staffList, setStaffList] = useState<PosStaff[]>([]);
  const [memberPackages, setMemberPackages] = useState<PosPackage[] | null>(null);
  const [extraLines, setExtraLines] = useState<ExtraLineDraft[]>([]);
  const [pickTab, setPickTab] = useState<PickTab>("SERVICE");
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
    setPickTab("SERVICE");
    setPickQuery("");
    setMemberPackages(null);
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
        // 套餐核销需要会员已购套餐（与收银台一致）
        getMemberPackages(r.data.memberId)
          .then((list) => {
            if (!cancelled) setMemberPackages(list);
          })
          .catch(() => {
            if (!cancelled) setMemberPackages([]);
          });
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
  const serviceOptions = useMemo<CatalogOption[]>(() => {
    if (!catalog) return [];
    return catalog.serviceCategories.flatMap((c) =>
      c.services.map((s) => ({
        key: `SERVICE:${s.id}`,
        kind: "SERVICE" as const,
        refId: s.id,
        name: s.name,
        category: c.name,
        unitPriceCents: Math.round(s.standardPrice * 100),
      }))
    );
  }, [catalog]);

  const productOptions = useMemo<CatalogOption[]>(() => {
    if (!catalog) return [];
    return catalog.productCategories.flatMap((c) =>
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
  }, [catalog]);

  const query = pickQuery.trim().toLowerCase();
  const matches = (text: string) => !query || text.toLowerCase().includes(query);

  const filteredServiceOptions = useMemo(
    () => serviceOptions.filter((o) => matches(o.name) || matches(o.category)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serviceOptions, query]
  );
  const filteredProductOptions = useMemo(
    () => productOptions.filter((o) => matches(o.name) || matches(o.category)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [productOptions, query]
  );
  const filteredPackageTypes = useMemo(() => {
    if (!catalog) return [];
    return catalog.packageTypes.filter(
      (pt) => matches(pt.name) || pt.items.some((i) => matches(i.name))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, query]);

  // 套餐核销：仅展示当前会员可用套餐中剩余次数 > 0 的项目
  const redeemGroups = useMemo(() => {
    return (memberPackages ?? [])
      .map((pkg) => ({
        pkg,
        items: pkg.items.filter(
          (it) => it.remaining > 0 && (matches(pkg.name) || matches(it.name))
        ),
      }))
      .filter((g) => g.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberPackages, query]);

  // 通用入车：同 key 累加数量（受剩余次数 / 库存限制）
  const addDraft = (draft: Omit<ExtraLineDraft, "quantity">) => {
    setExtraLines((prev) => {
      const found = prev.find((l) => l.key === draft.key);
      if (found) {
        return prev.map((l) =>
          l.key === draft.key
            ? {
                ...l,
                quantity: Math.min(l.stock != null ? l.stock : 999, l.quantity + 1),
              }
            : l
        );
      }
      return [...prev, { ...draft, quantity: 1 }];
    });
  };

  const addCatalogOption = (opt: CatalogOption) => {
    if (opt.stock != null && opt.stock <= 0) return;
    addDraft({
      key: opt.key,
      kind: opt.kind,
      refId: opt.refId,
      name: opt.name,
      ...(opt.skuId ? { skuId: opt.skuId, skuName: opt.skuName ?? null } : {}),
      unitPriceCents: opt.unitPriceCents,
      ...(opt.stock != null ? { stock: opt.stock } : {}),
    });
  };

  const addPackageType = (pt: PosCatalog["packageTypes"][number]) => {
    addDraft({
      key: `PACKAGE:${pt.id}`,
      kind: "PACKAGE",
      refId: pt.id,
      name: pt.name,
      unitPriceCents: Math.round(pt.price * 100),
    });
  };

  const addPackageRedeem = (pkg: PosPackage, item: PosPackage["items"][number]) => {
    addDraft({
      key: `PACKAGE_REDEMPTION:${pkg.id}:${item.kind}`,
      kind: "PACKAGE_REDEMPTION",
      refId: pkg.id,
      name: `${pkg.name} · ${item.name}`,
      redeemKind: item.kind,
      unitPriceCents: 0,
      // 剩余次数作为数量上限
      stock: item.remaining,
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

  // 提交给后端的附加消费行（后端按 refId 重新取价）
  const toExtraPayload = (lines: ExtraLineDraft[]) =>
    lines.map((l) => ({
      kind: l.kind,
      refId: l.refId,
      quantity: l.quantity,
      ...(l.skuId ? { skuId: l.skuId } : {}),
      ...(l.redeemKind ? { redeemKind: l.redeemKind } : {}),
      ...(l.kind === "SERVICE" ? { staffId: l.staffId ?? null } : {}),
    }));

  // 附加消费签名：数量 / 增删变化时重新预览（与后端同口径计价）
  const extraSig = extraLines
    .map((l) => `${l.key}*${l.quantity}*${l.staffId ?? ""}`)
    .join("|");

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
        extraLines: toExtraPayload(extraLines),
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
        extraLines: toExtraPayload(extraLines),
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
        <DialogContent size="workspace" layout="split">
          {data && (
            <>
              <DialogHeader>
                <DialogTitle hint="可选择洗护 / 美容 / 商品 / 套餐一起结算：寄养费与附加消费合并为一张订单、一张小票">
                  离店结算
                </DialogTitle>
              </DialogHeader>

              <DialogSplit>
                <DialogSplitMain className="flex flex-col overflow-hidden">
                  <div className="flex min-h-0 flex-1 flex-col gap-4">
                {/* 计费明细：固定，不随服务列表滚动 */}
                <div className="shrink-0 rounded-xl bg-secondary/60 p-3">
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

                <div className="grid shrink-0 grid-cols-2 gap-3">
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

                {/* 附加消费：服务 / 商品 / 套餐购买 / 套餐核销（与收银台一致的 tabs）
                    整块撑满剩余高度，仅可选列表在区域内滚动，上方计费信息保持常驻 */}
                <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-border/60 bg-card p-3">
                  <span className="shrink-0 text-body font-medium">附加消费（选填）</span>

                  {extraLines.length > 0 && (
                    <div className="mt-2 max-h-28 shrink-0 space-y-1.5 overflow-y-auto">
                      {extraLines.map((l) => (
                        <div
                          key={l.key}
                          className="rounded-lg bg-secondary/60 px-2.5 py-1.5"
                        >
                          <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-body">{l.name}</div>
                              <div className="tabular text-caption text-muted-foreground">
                                {KIND_LABEL[l.kind]} ·{" "}
                                {l.kind === "PACKAGE_REDEMPTION"
                                  ? "套餐核销（不收费）"
                                  : `¥${(l.unitPriceCents / 100).toFixed(2)}`}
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

                  <div className="relative mt-2 shrink-0">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={pickQuery}
                      onChange={(e) => setPickQuery(e.target.value)}
                      placeholder="搜索服务 / 商品 / 套餐"
                      className="h-8 w-full rounded-lg border border-input bg-card pl-7 pr-2 text-caption outline-none placeholder:text-muted-foreground focus:border-primary"
                    />
                  </div>

                  <Tabs
                    value={pickTab}
                    onValueChange={(v) => setPickTab(v as PickTab)}
                    className="mt-2 flex min-h-0 flex-1 flex-col"
                  >
                    <TabsList stretch="full" className="shrink-0">
                      <TabsTrigger value="SERVICE">
                        <Scissors className="h-3.5 w-3.5" />
                        服务
                      </TabsTrigger>
                      <TabsTrigger value="PRODUCT">
                        <Boxes className="h-3.5 w-3.5" />
                        商品
                      </TabsTrigger>
                      <TabsTrigger value="PACKAGE">
                        <Package className="h-3.5 w-3.5" />
                        套餐
                      </TabsTrigger>
                      <TabsTrigger value="PACKAGE_REDEMPTION">
                        <Ticket className="h-3.5 w-3.5" />
                        核销
                      </TabsTrigger>
                    </TabsList>

                    {/* 服务 */}
                    <TabsContent
                      value="SERVICE"
                      className="mt-1.5 min-h-0 flex-1 space-y-0.5 overflow-y-auto"
                    >
                      <CatalogOptionList
                        loading={!catalog}
                        emptyText="没有匹配的服务"
                        options={filteredServiceOptions}
                        onPick={addCatalogOption}
                      />
                    </TabsContent>

                    {/* 商品（有规格时按规格拆成独立可选项） */}
                    <TabsContent
                      value="PRODUCT"
                      className="mt-1.5 min-h-0 flex-1 space-y-0.5 overflow-y-auto"
                    >
                      <CatalogOptionList
                        loading={!catalog}
                        emptyText="没有匹配的商品"
                        options={filteredProductOptions}
                        onPick={addCatalogOption}
                      />
                    </TabsContent>

                    {/* 套餐购买 */}
                    <TabsContent
                      value="PACKAGE"
                      className="mt-1.5 min-h-0 flex-1 space-y-1 overflow-y-auto"
                    >
                      {!catalog ? (
                        <div className="px-2 py-2 text-caption text-muted-foreground">
                          目录加载中…
                        </div>
                      ) : filteredPackageTypes.length === 0 ? (
                        <div className="px-2 py-2 text-caption text-muted-foreground">
                          暂无在售套餐
                        </div>
                      ) : (
                        filteredPackageTypes.map((pt) => (
                          <button
                            key={pt.id}
                            type="button"
                            onClick={() => addPackageType(pt)}
                            className="flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-secondary"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-body">{pt.name}</span>
                                <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                  {pt.kind === "COUNT" ? "次卡" : "组合"}
                                </span>
                              </span>
                              <span className="block truncate text-caption text-muted-foreground">
                                含 {pt.items.map((i) => `${i.name}×${i.quantity}`).join("、")}
                              </span>
                              <span className="block text-caption text-muted-foreground">
                                {pt.validMonths} 个月有效
                              </span>
                            </span>
                            <span className="tabular shrink-0 text-caption text-primary">
                              ¥{pt.price.toFixed(2)} ＋
                            </span>
                          </button>
                        ))
                      )}
                    </TabsContent>

                    {/* 套餐核销：会员已购套餐剩余次数 */}
                    <TabsContent
                      value="PACKAGE_REDEMPTION"
                      className="mt-1.5 min-h-0 flex-1 space-y-1.5 overflow-y-auto"
                    >
                      {memberPackages === null ? (
                        <div className="px-2 py-2 text-caption text-muted-foreground">
                          加载中…
                        </div>
                      ) : redeemGroups.length === 0 ? (
                        <div className="px-2 py-2 text-caption text-muted-foreground">
                          该会员暂无可用套餐
                        </div>
                      ) : (
                        redeemGroups.map(({ pkg, items }) => (
                          <div
                            key={pkg.id}
                            className="rounded-lg bg-secondary/60 px-2.5 py-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-body font-medium">
                                {pkg.name}
                              </span>
                              <span className="shrink-0 text-caption text-muted-foreground">
                                {new Date(pkg.expiresAt).toLocaleDateString("zh-CN")} 到期
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {items.map((item) => (
                                <button
                                  key={`${item.kind}:${item.name}`}
                                  type="button"
                                  onClick={() => addPackageRedeem(pkg, item)}
                                  className="rounded-md border border-border/70 px-2 py-1 text-caption hover:border-primary/50 hover:bg-primary-soft"
                                >
                                  {item.name} 余 {item.remaining} ＋
                                </button>
                              ))}
                            </div>
                          </div>
                        ))
                      )}
                    </TabsContent>
                  </Tabs>
                </div>
                  </div>
                </DialogSplitMain>

                <DialogSplitAside>
                  <div className="space-y-3">
                  {/* 会员信息常驻右栏：不随左栏滚动而移出视野 */}
                  <div className="rounded-xl border border-border/60 bg-card p-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                        <UserRound className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-body font-medium">{data.memberName}</div>
                        <div className="truncate text-caption text-muted-foreground">
                          {data.petName} · {data.cageCode}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-2 text-caption">
                      <span className="text-muted-foreground">寄养单号</span>
                      <span className="tabular">{data.boardingNo}</span>
                    </div>
                  </div>
                  {!preview && (
                    <div className="py-6 text-center text-caption text-muted-foreground">
                      费用计算中…
                    </div>
                  )}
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
                  </div>
                </DialogSplitAside>
              </DialogSplit>

              <DialogFooter>
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  <X className="h-4 w-4" />
                  取消
                </Button>
                <Button onClick={handleSubmit} disabled={pending || !preview}>
                  <LogOut className="h-4 w-4" />
                  {pending ? "结算中…" : "确认离店结算"}
                </Button>
              </DialogFooter>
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

// 服务 / 商品可选列表（空态区分「加载中 / 无匹配」）
function CatalogOptionList({
  loading,
  emptyText,
  options,
  onPick,
}: {
  loading: boolean;
  emptyText: string;
  options: CatalogOption[];
  onPick: (opt: CatalogOption) => void;
}) {
  if (loading) {
    return (
      <div className="px-2 py-2 text-caption text-muted-foreground">目录加载中…</div>
    );
  }
  if (options.length === 0) {
    return (
      <div className="px-2 py-2 text-caption text-muted-foreground">{emptyText}</div>
    );
  }
  return (
    <>
      {options.map((opt) => {
        const out = opt.stock != null && opt.stock <= 0;
        return (
          <button
            key={opt.key}
            type="button"
            disabled={out}
            onClick={() => onPick(opt)}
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
      })}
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
