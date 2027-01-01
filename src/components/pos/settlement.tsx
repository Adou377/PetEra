"use client";

import { useEffect, useState, useTransition } from "react";
import { motion } from "motion/react";
import { Wallet, Check, Coins, Ticket, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { toast } from "sonner";
import { usePosCart, useCartTotals, waiveAmountFor } from "@/stores/pos-cart";
import { settleOrder } from "@/app/(app)/pos/actions";
import { memberCoupons, previewCoupon } from "@/app/(app)/marketing/actions";
import type { CouponView, PreviewCouponResult } from "@/app/(app)/marketing/actions";
import { ReceiptDialog } from "@/components/orders/receipt-dialog";
import type { OrderReceipt } from "@/lib/contract/orders";
import { springSuccess } from "@/lib/design/motion";
import { paymentCapCents, setPaymentAmount } from "@/lib/payment-allocation";
import { cn } from "@/lib/utils";
import { formatCents } from "@/lib/format";
import { formatCouponBenefit } from "@/lib/coupon-display";

type PayMethod = "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";

const METHODS: { key: PayMethod; label: string }[] = [
  { key: "WECHAT", label: "微信" },
  { key: "ALIPAY", label: "支付宝" },
  { key: "CASH", label: "现金" },
  { key: "BALANCE", label: "余额" },
];

// 金额输入清洗：仅保留数字与至多一个小数点，小数最多两位（元），
// 避免出现 1.001 这类无法以「分」表示的金额
function sanitizeMoneyInput(value: string): string {
  const digits = value.replace(/[^\d.]/g, "");
  const [rawInt = "", ...rest] = digits.split(".");
  // 去掉多余的前导 0（保留「0.xx」形式）
  const intPart = rawInt.replace(/^0+(?=\d)/, "");
  if (rest.length === 0) return intPart;
  return `${intPart}.${rest.join("").slice(0, 2)}`;
}

export function Settlement() {
  const { items, member, payments, editingPayment, setEditingPayment, clear, setLastOrderNo, pendingOrderId, boardingInfo } =
    usePosCart();
  const boardingDrafts = usePosCart((s) => s.boardingDrafts);
  const { rawTotalCents, discountTotalCents, savedCents, waiveCents } = useCartTotals();
  const setWaiveCents = usePosCart((s) => s.setWaiveCents);
  const [pending, startTransition] = useTransition();
  const [showSuccess, setShowSuccess] = useState(false);
  // P0-1：结算成功后的电子小票
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const [receiptOrderId, setReceiptOrderId] = useState<string | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  // P1-D：优惠券
  const [coupon, setCoupon] = useState<PreviewCouponResult | null>(null);
  // 会员可用券（WS1：选中会员后展示可一键使用）
  const [couponResult, setCouponResult] = useState<{
    memberId: string;
    list: CouponView[];
  } | null>(null);

  // 选中会员后加载其可用券（状态 AVAILABLE 且未过期）
  useEffect(() => {
    if (!member?.id) return;
    const memberId = member.id;
    let cancelled = false;
    memberCoupons(memberId)
      .then((list) => {
        if (!cancelled) setCouponResult({ memberId, list });
      })
      .catch(() => {
        if (!cancelled) setCouponResult({ memberId, list: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [member?.id]);

  // 只展示当前所选会员的券；切换会员时旧数据自动失效
  const availableCoupons =
    member?.id && couponResult?.memberId === member.id ? couponResult.list : [];

  // 整单抹零对普通购物车与待结算单都生效
  const canWaive = true;

  // P1-D：券后应收（券与等级折扣互斥取更优，与 ledger 口径一致：
  // 先取 min(等级折扣价, 仅用券价)，再减抹零）
  // 抹零基数统一取「券后、抹零前」的应收，保证抹零后不为负、也不超过该基数
  const preWaiveCents = Math.max(
    0,
    coupon?.ok ? Math.min(discountTotalCents, coupon.couponOnlyCents) : discountTotalCents
  );
  const appliedWaiveCents = canWaive ? Math.min(waiveCents, preWaiveCents) : 0;
  const settled = preWaiveCents - appliedWaiveCents;

  // 寄养上下文（预登记 BOARDING 单或草稿寄养）：押金汇总抵充「券后、抹零后」的应付，顾客只需补付差额
  const isBoardingContext = !!boardingInfo || boardingDrafts.length > 0;
  const depositCents =
    (boardingInfo?.depositCents ?? 0) +
    boardingDrafts.reduce((s, d) => s + d.depositCents, 0);
  const depositUsedCents = isBoardingContext ? Math.min(depositCents, settled) : 0;
  const depositRefundCents = isBoardingContext ? Math.max(0, depositCents - settled) : 0;
  const cashDueCents = settled - depositUsedCents;

  const paid = payments.reduce((s, p) => s + p.cents, 0);
  const balanceCents = member?.balance ? Math.round(member.balance * 100) : 0;
  const canSettle =
    items.length > 0 &&
    !editingPayment &&
    paid === cashDueCents &&
    items.every((i) => {
      // 套餐核销与套餐购买必须绑定会员
      if (i.kind === "PACKAGE_REDEMPTION" || i.kind === "PACKAGE") return !!member;
      return true;
    });

  // P1-D：使用优惠券（预校验，不落库）
  const applyCoupon = async (code: string) => {
    const r = await previewCoupon({
      code,
      memberId: member?.id ?? null,
      orderAmountCents: rawTotalCents,
    });
    if (r.ok) {
      setCoupon(r);
      // 真正省下的钱 = 原折后合计 − 取券后价格，与服务端 quoteOrder「取更优」口径一致；
      // 券未优于会员折扣时服务端不会采用也不消耗该券，这里必须提示而不是宣称抵扣。
      const effectiveCents = Math.max(
        0,
        discountTotalCents - Math.min(discountTotalCents, r.couponOnlyCents)
      );
      if (effectiveCents > 0) {
        toast.success(`券「${r.name}」可用，本单优惠 ¥${formatCents(effectiveCents)}`);
      } else {
        toast.warning(`券「${r.name}」可用，但未优于当前会员折扣，本单不产生额外优惠`);
      }
    } else {
      setCoupon(null);
      toast.error(r.error);
    }
  };

  const clearCoupon = () => setCoupon(null);

  // D-1：购物车合计变化（合并/加草稿/删行）后，按新合计自动重跑券预校验；
  // 券仍可用则刷新优惠额，失效则清除并提示（不阻断操作）。
  const appliedCouponCode = coupon?.ok ? coupon.code : null;
  useEffect(() => {
    if (!appliedCouponCode) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      // 清单已清空（会员变动 / 取消载入待结算单）：静默清除券，不弹失效提示
      if (items.length === 0) {
        if (!cancelled) setCoupon(null);
        return;
      }
      try {
        const r = await previewCoupon({
          code: appliedCouponCode,
          memberId: member?.id ?? null,
          orderAmountCents: rawTotalCents,
        });
        if (cancelled) return;
        if (r.ok) {
          setCoupon(r);
        } else {
          setCoupon(null);
          toast.warning(`合计变化后券不可用：${r.error}`);
        }
      } catch {
        /* 预校验失败不阻断结算 */
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [appliedCouponCode, rawTotalCents, member?.id, items.length]);

  const handleSettle = () => {
    if (!canSettle) return;
    startTransition(async () => {
      // 寄养草稿行由服务端按寄养记录重新计费（不信任前端价），这里过滤掉不上传
      const draftIds = new Set(boardingDrafts.map((d) => d.boardingId));
      const lines = items
        .filter((i) => !(i.kind === "BOARDING_FEE" && draftIds.has(i.refId)))
        .map((i) => ({
          kind: i.kind,
          refId: i.refId,
          name: i.name,
          // 改原价后的金额作为本次原价快照
          unitPriceCents: i.customUnitPriceCents ?? i.unitPriceCents,
          quantity: i.quantity,
          discount: i.discount,
          ...(i.redeemKind ? { redeemKind: i.redeemKind } : {}),
          ...(i.manualDiscount != null ? { manualDiscount: i.manualDiscount } : {}),
          ...(i.finalPriceCents != null ? { finalPriceCents: i.finalPriceCents } : {}),
          ...(i.staffId ? { staffId: i.staffId } : {}),
          ...(i.skuId ? { skuId: i.skuId } : {}),
          ...(i.skuName ? { skuName: i.skuName } : {}),
        }));
      const waivePart = {
        ...(canWaive && appliedWaiveCents > 0 ? { waiveCents: appliedWaiveCents } : {}),
      };
      const couponPart = coupon?.ok ? { couponCode: coupon.code } : {};

      // 统一结算入口：后端按 orderId/BOARDING 关联或 boardingDrafts 自动走寄养结算编排
      const result = await settleOrder({
        memberId: member?.id ?? null,
        lines,
        ...waivePart,
        ...couponPart,
        ...(pendingOrderId ? { orderId: pendingOrderId } : {}),
        ...(boardingDrafts.length > 0
          ? {
              boardingDrafts: boardingDrafts.map((d) => ({
                boardingId: d.boardingId,
                actualCheckOutAt: d.actualCheckOutAt,
                discountCents: d.discountCents,
                extraFeeCents: d.extraFeeCents,
              })),
            }
          : {}),
        payments,
      });
      if (result.ok) {
        setShowSuccess(true);
        // P0-1：弹出电子小票；订单已落库，当前购物车与结算状态立即清空
        setReceipt(result.data.receipt);
        setReceiptOrderId(result.data.orderId);
        setReceiptOpen(true);
        toast.success(pendingOrderId ? `待结算单 ${result.data.orderNo} 已结清` : `订单 ${result.data.orderNo} 已入账`);
        clear();
        clearCoupon();
        setLastOrderNo(result.data.orderNo);
      } else {
        toast.error(result.error);
      }
    });
  };

  return (
    <>
      <div
        aria-label="结算"
        className="material flex h-full flex-col rounded-2xl border border-border/60 px-5 py-4 shadow-popover"
      >
      {boardingInfo && (
        <div className="mt-2 first:mt-0 rounded-lg bg-secondary/60 px-3 py-2 text-caption text-muted-foreground">
          寄养单 {boardingInfo.boardingNo} · {boardingInfo.petName} · {boardingInfo.cageCode} 笼 · {boardingInfo.days} 天
        </div>
      )}
      {boardingDrafts.length > 0 && (
        <div className="mt-2 first:mt-0 rounded-lg bg-secondary/60 px-3 py-2 text-caption text-muted-foreground">
          待离店寄养 {boardingDrafts.length} 只：{boardingDrafts.map((d) => `${d.petName}（${d.cageCode}）`).join("、")}
          <span className="block text-[11px]">结算收银成功才正式离店并释放笼位</span>
        </div>
      )}

      {/* 内容区：金额明细/优惠券/支付方式在同一栏内滚动，避免展开时撑高整页 */}
      <div className="mt-4 first:mt-0 min-h-0 flex-1 overflow-y-auto pb-1 pr-1 [scrollbar-gutter:stable]">
      {/* 金额明细 */}
      <div className="space-y-2">
        <Row label="原价" value={rawTotalCents} />
        {savedCents > 0 && (
          <Row label="优惠" value={-savedCents} accent="text-success" />
        )}
        {coupon?.ok && (
          <Row label={`券「${coupon.name}」`} value={-coupon.benefitCents} accent="text-success" />
        )}
        {canWaive && (
          <WaiveEditor
            baseCents={preWaiveCents}
            waiveCents={appliedWaiveCents}
            onSet={setWaiveCents}
          />
        )}
        {isBoardingContext && depositUsedCents > 0 && (
          <Row label="押金抵充" value={-depositUsedCents} accent="text-success" />
        )}
        {isBoardingContext && depositRefundCents > 0 && (
          <Row label="押金多退（退回余额）" value={depositRefundCents} accent="text-info" />
        )}
        <div className="my-2 border-t border-border/60" />
        <div className="flex items-center justify-between">
          <span className="text-body font-medium">{isBoardingContext ? "需补付" : "应收"}</span>
          <motion.span
            key={cashDueCents}
            initial={{ scale: 1 }}
            animate={{ scale: showSuccess ? 1.08 : 1 }}
            transition={springSuccess}
            className="tabular text-title font-semibold text-primary-ink"
          >
            ¥{formatCents(cashDueCents)}
          </motion.span>
        </div>
      </div>

      {/* P1-D：优惠券（选中会员后一键使用其可用券） */}
      {(coupon?.ok || availableCoupons.length > 0) && (
        <div className="mt-3">
          {coupon?.ok ? (
            <div className="flex items-center justify-between rounded-lg bg-primary-soft px-3 py-2">
              <span className="flex items-center gap-1.5 text-caption font-medium text-primary-ink">
                <Ticket className="h-3.5 w-3.5" />
                {coupon.name} − {coupon.type === "FIXED_AMOUNT" ? "满减" : "折扣"}券
              </span>
              <Button variant="text" size="sm" iconOnly
                type="button"
                onClick={clearCoupon}
                className="rounded p-1 text-muted-foreground hover:bg-primary/10 hover:text-primary"
                title="移除券"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {availableCoupons.map((c) => (
                <Button variant="outline" size="sm"
                  key={c.id}
                  type="button"
                  onClick={() => void applyCoupon(c.code)}
                  className="rounded-md border border-primary/30 bg-primary-soft px-2 py-1 text-[11px] font-medium text-primary-ink transition-colors hover:border-primary h-auto"
                  title={`券码 ${c.code}，有效期至 ${c.expiresAt.slice(0, 10)}`}
                >
                  {c.templateName} ·{" "}
                  {formatCouponBenefit(c.type, c.value)}
                  {c.threshold > 0 ? `（满 ¥${c.threshold.toFixed(0)}）` : ""}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 支付方式 */}
      <div className="mt-4">
        <Button
          variant="text"
          onClick={() => setEditingPayment(!editingPayment)}
          aria-expanded={editingPayment}
          className="h-auto w-full justify-between gap-3 rounded-xl border border-border/60 bg-card px-3 py-2.5 hover:bg-card hover:border-primary/40"
        >
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap text-body">
            <Wallet className="h-4 w-4 shrink-0 text-muted-foreground" />
            支付方式
          </div>
          {payments.length > 0 ? (
            <div className="tabular flex min-w-0 flex-col items-end gap-0.5 text-right text-caption text-muted-foreground">
              {payments.map((p) => (
                <span key={p.method} className="whitespace-nowrap">
                  {METHODS.find((m) => m.key === p.method)?.label ?? ""} ¥{formatCents(p.cents)}
                </span>
              ))}
            </div>
          ) : (
            <span className="tabular shrink-0 whitespace-nowrap text-caption text-muted-foreground">
              未分配
            </span>
          )}
        </Button>

        <Collapse open={editingPayment}>
          <div className="mt-2 space-y-2">
            <PaymentMethodPicker
              settled={cashDueCents}
              balanceCents={balanceCents}
            />
            <div className="flex items-center justify-between text-caption">
              <span className="text-muted-foreground">已分配</span>
              <span className={cn("tabular", paid === cashDueCents ? "text-success" : "text-muted-foreground")}>
                ¥{formatCents(paid)} / ¥{formatCents(cashDueCents)}
              </span>
            </div>
            <Button
              variant="secondary"
              size="md"
              className="w-full"
              onClick={() => setEditingPayment(false)}
            >
              <Check className="h-4 w-4" />
              完成分配
            </Button>
          </div>
        </Collapse>
      </div>
      </div>

      {/* 结算按钮 */}
      <div className="shrink-0 pt-4">
        <Button
          variant="primary"
          size="lg"
          fullWidth
          stableWidth
          loading={pending}
          loadingLabel="结算中…"
          success={showSuccess}
          successLabel="已入账"
          contentKey={cashDueCents}
          disabled={!canSettle}
          onClick={handleSettle}
        >
          <Check className="h-4 w-4" />
          结算收银 ¥{formatCents(cashDueCents)}
        </Button>
        <p className="mt-2 text-center text-caption text-muted-foreground">
          散客也可结算，结算后可在小票中转为会员
        </p>
      </div>
      </div>

      <ReceiptDialog
        open={receiptOpen}
        receipt={receipt}
        orderId={receiptOrderId}
        onOpenChange={setReceiptOpen}
        onConverted={(data) => setReceipt(data.receipt)}
        onClosed={() => {
          setReceipt(null);
          setReceiptOrderId(null);
          setShowSuccess(false);
          clear();
          clearCoupon();
        }}
      />
    </>
  );
}

function Row({ label, value, accent }: { label: string; value: number; accent?: string }) {
  return (
    <div className="flex items-center justify-between text-caption">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("tabular", accent)}>
        {value >= 0 ? "¥" : "-¥"}
        {formatCents(Math.abs(value))}
      </span>
    </div>
  );
}

// 整单抹零：两种方式都基于同一条「券后、抹零前应收」向下取整
// 抹到角 = 舍去分位，保留到 0.1 元（12.34 → 12.30）
// 抹到元 = 舍去角、分，保留到整元（12.34 → 12.00）
// 改动后 store 会清空已分配支付
function WaiveEditor({
  baseCents,
  waiveCents,
  onSet,
}: {
  baseCents: number;
  waiveCents: number;
  onSet: (cents: number) => void;
}) {
  const [text, setText] = useState("");
  const [prevWaive, setPrevWaive] = useState(waiveCents);
  const [focused, setFocused] = useState(false);

  // 外部值变化（快捷按钮/取单载入/券变化）时同步本地文本；
  // 输入框聚焦时以用户输入为准，不回写格式化文本，避免打断正在进行的输入
  if (prevWaive !== waiveCents) {
    setPrevWaive(waiveCents);
    if (!focused) {
      setText(waiveCents > 0 ? formatCents(waiveCents) : "");
    }
  }

  const commit = (value: string) => {
    const cleaned = sanitizeMoneyInput(value);
    setText(cleaned);
    const yuan = parseFloat(cleaned);
    if (Number.isNaN(yuan)) {
      onSet(0);
      return;
    }
    // 手动输入同样受应收上限约束，避免抹零超过应收或出现负数
    onSet(Math.min(baseCents, Math.max(0, Math.round(yuan * 100))));
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-caption">
        <span className="flex items-center gap-1 text-muted-foreground">
          <Coins className="h-3 w-3" />
          抹零
        </span>
        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm"
            type="button"
            onClick={() => onSet(waiveAmountFor(baseCents, "JIAO"))}
            className="rounded-md border border-border/70 px-1.5 py-0.5 text-[11px] hover:border-primary/50 hover:bg-primary-soft h-auto"
            title="舍去分位，应收保留到 0.1 元（如 12.34 → 12.30）"
          >
            抹到角
          </Button>
          <Button variant="outline" size="sm"
            type="button"
            onClick={() => onSet(waiveAmountFor(baseCents, "YUAN"))}
            className="rounded-md border border-border/70 px-1.5 py-0.5 text-[11px] hover:border-primary/50 hover:bg-primary-soft h-auto"
            title="舍去角、分，应收保留到整元（如 12.34 → 12.00）"
          >
            抹到元
          </Button>
          <input
            type="text"
            inputMode="decimal"
            value={text}
            placeholder="0.00"
            onChange={(e) => commit(e.target.value)}
            onFocus={() => {
              setFocused(true);
            }}
            onBlur={() => {
              setFocused(false);
              setText(waiveCents > 0 ? formatCents(waiveCents) : "");
            }}
            className="tabular h-7 w-20 rounded-md border border-border/60 bg-card px-2 text-right text-caption outline-none focus:border-primary/50"
          />
          {waiveCents > 0 && (
            <Button variant="link" size="sm"
              type="button"
              onClick={() => onSet(0)}
              className="text-[11px] text-muted-foreground hover:text-destructive h-auto"
            >
              清除
            </Button>
          )}
        </div>
      </div>
      {waiveCents > 0 && <Row label="已抹零" value={-waiveCents} accent="text-success" />}
    </div>
  );
}

function PaymentMethodPicker({
  settled,
  balanceCents,
}: {
  settled: number;
  balanceCents: number;
}) {
  const payments = usePosCart((s) => s.payments);
  const setPayments = usePosCart((s) => s.setPayments);

  const maxFor = (method: PayMethod) => paymentCapCents(settled, payments, method);

  const setAmount = (method: PayMethod, cents: number) =>
    setPayments(setPaymentAmount(settled, payments, method, cents));

  const current = (method: PayMethod) =>
    payments.find((p) => p.method === method)?.cents ?? 0;

  return (
    <div className="space-y-2">
      {METHODS.map((m) => {
        const val = current(m.key);
        return (
          <div
            key={m.key}
            className="flex items-center gap-2 rounded-lg bg-secondary/60 px-3 py-2"
          >
            <span className="w-12 text-body">{m.label}</span>
            <PaymentInput
              cents={val}
              maxCents={maxFor(m.key)}
              onCentsChange={(c) => setAmount(m.key, c)}
            />
            <Button
              variant="text"
              size="md"
              hoverSurface={false}
              onClick={() => setAmount(m.key, 0)}
              className="px-1.5 text-caption text-muted-foreground hover:text-destructive"
            >
              清空
            </Button>
            {m.key === "BALANCE" && (
              <Button
                variant="text"
                size="md"
                hoverSurface={false}
                onClick={() =>
                  setAmount("BALANCE", Math.min(balanceCents, maxFor("BALANCE")))
                }
                className="px-1.5 text-caption text-info underline-offset-2 hover:underline"
              >
                全额
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PaymentInput({
  cents,
  maxCents,
  onCentsChange,
}: {
  cents: number;
  maxCents: number;
  onCentsChange: (cents: number) => void;
}) {
  const [text, setText] = useState(cents > 0 ? formatCents(cents) : "");
  const [prevCents, setPrevCents] = useState(cents);
  const [focused, setFocused] = useState(false);

  // 外部值变化（如点击「全额」「清空」）时同步本地文本。
  // 采用 React 官方「渲染期间调整状态」模式（adjusting state during render）。
  // 关键：输入框聚焦期间以用户输入为准，不回写格式化文本，
  // 否则「输入 1」会被立刻改写成 1.00，后续数字被两位小数截断而无法继续输入。
  if (prevCents !== cents) {
    setPrevCents(cents);
    if (!focused) {
      setText(cents > 0 ? formatCents(cents) : "");
    }
  }

  const commit = (value: string) => {
    const cleaned = sanitizeMoneyInput(value);
    const yuan = parseFloat(cleaned);
    const rawCents = Number.isNaN(yuan) ? 0 : Math.round(yuan * 100);
    // 支付金额不得超过当前应收，超出时收敛为应收金额
    const c = Math.min(rawCents, maxCents);
    setText(c !== rawCents ? formatCents(c) : cleaned);
    onCentsChange(c);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      placeholder="0.00"
      onChange={(e) => commit(e.target.value)}
      onFocus={() => {
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        const yuan = parseFloat(text);
        const c = Number.isNaN(yuan) ? 0 : Math.round(yuan * 100);
        setText(c > 0 ? formatCents(c) : "");
      }}
      className="tabular h-8 w-full flex-1 rounded-md border border-border/60 bg-card px-2 text-right text-body outline-none focus:border-primary/50"
    />
  );
}
