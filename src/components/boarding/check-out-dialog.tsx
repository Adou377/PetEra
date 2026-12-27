"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Store, UserRound, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { toLocalDateTimeInput } from "@/lib/date";
import { formatCents } from "@/lib/format";
// 计费天数口径：与服务端、Electron 主进程共用同一实现
import { boardingDays } from "@/lib/boarding-days";
import {
  getCheckOutData,
  previewBoardingFee,
  registerBoardingCheckOut,
} from "@/app/(app)/boarding/actions";
import { getPosMemberById } from "@/app/(app)/pos/actions";
import type { PreviewBoardingFeeData } from "@/lib/contract/boarding";
import { usePosCart } from "@/stores/pos-cart";
import type { BoardingDraft } from "@/stores/pos-cart";

function parseMoneyCents(value: string): number {
  const n = Math.round(parseFloat(value || "0") * 100);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function CheckOutDialog({
  boarding,
  open,
  onOpenChange,
  onDone,
  mode = "register",
  onAddDraft,
}: {
  boarding: { id: string };
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
  // register：寄养页离店确认（登记离店 / 跳转收银台草稿）；pos：收银台内加入草稿，不写库
  mode?: "register" | "pos";
  onAddDraft?: (draft: BoardingDraft) => void;
}) {
  const router = useRouter();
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
    return toLocalDateTimeInput(d);
  });
  const [discount, setDiscount] = useState("");
  const [extraFee, setExtraFee] = useState("");
  const [preview, setPreview] = useState<PreviewBoardingFeeData | null>(null);
  const [pending, startTransition] = useTransition();

  // 打开 / 切换寄养单时重置表单
  const resetKey = `${open ? "1" : "0"}:${boarding.id}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (resetKey !== prevResetKey) {
    setPrevResetKey(resetKey);
    setDiscount("");
    setExtraFee("");
    setPreview(null);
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
        setCheckOutAt(toLocalDateTimeInput(defaultCheckOut));
      } else {
        toast.error(r.error);
        onOpenChange(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, boarding.id, onOpenChange]);

  // 实时计费预览（会员折后、券前；最终以收银台结算口径为准）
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
      });
      if (!cancelled && r.ok) setPreview(r.data);
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [data, checkOutAt, discount, extraFee]);

  const memberDiscountCents = useMemo(
    () => (preview ? preview.boardingMemberDiscountCents : 0),
    [preview]
  );

  // 组装寄养草稿（POS 清单用）：载入/跳转都不写库，结算收银才关单放笼位
  const buildDraft = (): BoardingDraft | null => {
    if (!data) return null;
    const d = new Date(checkOutAt);
    if (Number.isNaN(d.getTime())) return null;
    const discountCents = parseMoneyCents(discount);
    const extraFeeCents = parseMoneyCents(extraFee);
    const dailyRateCents = Math.round(data.dailyRate * 100);
    const days = boardingDays(data.checkInAt, d);
    const standardFeeCents = Math.max(
      0,
      days * dailyRateCents + extraFeeCents - discountCents
    );
    return {
      boardingId: data.boardingId,
      boardingNo: data.boardingNo,
      petName: data.petName,
      cageCode: data.cageCode,
      checkInAt: data.checkInAt,
      dailyRateCents,
      depositCents: Math.round(data.deposit * 100),
      actualCheckOutAt: d.toISOString(),
      discountCents,
      extraFeeCents,
      standardFeeCents,
    };
  };

  // 收银台内：仅加入购物车草稿，不写库、不关单
  const handleAddDraft = () => {
    if (!data || !onAddDraft) return;
    const draft = buildDraft();
    if (!draft) return toast.error("请选择离店时间");
    onAddDraft(draft);
    toast.success("已加入收银清单，结算收银时正式离店");
    onDone();
  };

  // 寄养页：登记离店（稍后结）——立即离店并生成 BOARDING 待结算单（保持 v1.5 语义）
  const handleRegister = () => {
    if (!data) return;
    const draft = buildDraft();
    if (!draft) return toast.error("请选择离店时间");
    startTransition(async () => {
      const r = await registerBoardingCheckOut({
        boardingId: draft.boardingId,
        actualCheckOutAt: draft.actualCheckOutAt,
        discountCents: draft.discountCents,
        extraFeeCents: draft.extraFeeCents,
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("已登记离店，订单已转入收银台待结算");
      onDone();
    });
  };

  // 寄养页：跳转收银台结账（D-4）——只把寄养草稿带进收银台，不关单不放笼位
  const handleJumpToPos = () => {
    if (!data) return;
    const draft = buildDraft();
    if (!draft) return toast.error("请选择离店时间");
    startTransition(async () => {
      const posMember = await getPosMemberById(data.memberId);
      if (!posMember) {
        toast.error("会员不存在");
        return;
      }
      const store = usePosCart.getState();
      store.clear();
      store.setMember(posMember);
      store.addBoardingDraft(draft);
      toast.success("已把寄养加入收银清单，结算收银时正式离店");
      onDone();
      router.push("/pos");
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        {data ? (
          <>
            <DialogHeader>
              <DialogTitle
                hint={
                  mode === "pos"
                    ? "确认离店日期与金额后加入收银清单；仅加入草稿，结算收银成功才正式离店并释放笼位"
                    : "跳转收银台结账仅把寄养加入收银清单（结算收银才正式离店）；登记离店（稍后结）将立即离店并转入收银台待结算"
                }
              >
                {mode === "pos" ? "寄养离店 · 加入清单" : "离店登记"}
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-3">
              {/* 会员与寄养信息 */}
              <div className="rounded-xl border border-border/60 bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
                    <UserRound className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-body font-medium">{data.memberName}</div>
                    <div className="truncate text-caption text-muted-foreground">
                      {data.petName} · {data.cageCode} 笼
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-2 text-caption">
                  <span className="text-muted-foreground">寄养单号</span>
                  <span className="tabular">{data.boardingNo}</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-caption">
                  <span className="text-muted-foreground">入住时间</span>
                  <span className="tabular">{formatDateTime(data.checkInAt)}</span>
                </div>
              </div>

              <div>
                <Label>离店时间</Label>
                <DatePicker
                  type="datetime-local"
                  value={checkOutAt}
                  onChange={setCheckOutAt}
                  clearable
                />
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

              {/* 费用预估 */}
              <div className="space-y-1.5 rounded-xl border border-border/60 bg-card p-3 text-caption">
                {!preview ? (
                  <div className="py-4 text-center text-muted-foreground">费用计算中…</div>
                ) : (
                  <>
                    <PreviewRow
                      label={`寄养费用（${preview.days} 天，含优惠/加收）`}
                      value={`¥${formatCents(preview.boardingStandardCents)}`}
                    />
                    {memberDiscountCents > 0 && (
                      <PreviewRow
                        label="已享会员寄养折扣"
                        value={`-¥${formatCents(memberDiscountCents)}`}
                        accent="text-success"
                      />
                    )}
                    <div className="my-1 border-t border-border/60" />
                    <PreviewRow
                      label="合计"
                      value={`¥${formatCents(preview.totalCents)}`}
                    />
                    <PreviewRow
                      label="押金抵充"
                      value={`-¥${formatCents(preview.depositUsedCents)}`}
                      accent="text-success"
                    />
                    {preview.balanceRefundCents > 0 && (
                      <PreviewRow
                        label="押金多退（退回余额）"
                        value={`+¥${formatCents(preview.balanceRefundCents)}`}
                        accent="text-info"
                      />
                    )}
                    <div className="my-1 border-t border-border/60" />
                    <div className="flex items-center justify-between">
                      <span className="text-body font-medium">需补付</span>
                      <span
                        className={cn(
                          "tabular text-body font-medium",
                          preview.payableCents > 0 ? "text-primary-ink" : "text-success"
                        )}
                      >
                        {preview.payableCents > 0
                          ? `¥${formatCents(preview.payableCents)}`
                          : "已结清"}
                      </span>
                    </div>
                    <p className="pt-1 text-caption text-muted-foreground">
                      附加消费与用券请在收银台结算时操作（不支持在寄养页选券）。
                    </p>
                  </>
                )}
              </div>
            </div>

            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                <X className="h-4 w-4" />
                取消
              </Button>
              {mode === "pos" ? (
                <Button
                  onClick={handleAddDraft}
                  disabled={pending || !preview}
                  title="仅加入当前收银清单；结算收银成功才正式离店并释放笼位"
                >
                  <Store className="h-4 w-4" />
                  加入收银台清单
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    onClick={handleRegister}
                    disabled={pending || !preview}
                    title="立即关闭寄养记录并释放笼位，订单转入收银台待结算，稍后结账"
                  >
                    <LogOut className="h-4 w-4" />
                    登记离店（稍后结）
                  </Button>
                  <Button
                    onClick={handleJumpToPos}
                    disabled={pending || !preview}
                    title="只把寄养加入收银台清单（不关单不放笼位），结算收银时才正式离店"
                  >
                    <Store className="h-4 w-4" />
                    {pending ? "处理中…" : "跳转收银台结账"}
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        ) : (
          <div className="py-10 text-center text-caption text-muted-foreground">加载中…</div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PreviewRow({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("tabular", accent)}>{value}</span>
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
