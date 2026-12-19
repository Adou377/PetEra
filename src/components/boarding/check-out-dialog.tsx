"use client";

import { useEffect, useState, useTransition } from "react";
import { LogOut, X } from "lucide-react";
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
import type { BoardingView } from "@/app/(app)/boarding/actions";

const PAY_LABEL: Record<string, string> = {
  WECHAT: "微信",
  ALIPAY: "支付宝",
  CASH: "现金",
  BALANCE: "余额",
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
  const [preview, setPreview] = useState<{ days: number; totalCents: number; depositUsedCents: number; balanceRefundCents: number; payableCents: number; memberDiscountCents: number } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    getCheckOutData(boarding.id).then((r) => {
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
  }, [open, boarding.id, onOpenChange]);

  // 实时计费预览
  useEffect(() => {
    if (!data) return;
    const d = new Date(checkOutAt);
    if (Number.isNaN(d.getTime())) return;
    const discountCents = Math.round(parseFloat(discount || "0") * 100);
    const extraCents = Math.round(parseFloat(extraFee || "0") * 100);
    const timer = setTimeout(async () => {
      const r = await previewBoardingFee({
        boardingId: data.boardingId,
        checkOutAt: d.toISOString(),
        discountCents: Number.isNaN(discountCents) ? 0 : discountCents,
        extraFeeCents: Number.isNaN(extraCents) ? 0 : extraCents,
      });
      if (r.ok) setPreview(r.data);
    }, 200);
    return () => clearTimeout(timer);
  }, [data, checkOutAt, discount, extraFee]);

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
      });
      if (r.ok) {
        toast.success("已离店结算，笼位已释放");
        onDone();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {data && (
          <>
            <DialogHeader>
              <DialogTitle hint="确认离店时间与补付方式；结算完成后笼位自动释放">离店结算</DialogTitle>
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

              {preview && (
                <div className="space-y-1.5 rounded-xl border border-border/60 bg-card p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-caption text-muted-foreground">寄养天数</span>
                    <span className="tabular text-body font-medium">{preview.days} 天</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-caption text-muted-foreground">寄养费用（{preview.days} 天，含附加费/减免）</span>
                    <span className="tabular text-body font-medium">¥{(preview.totalCents / 100).toFixed(2)}</span>
                  </div>
                  {preview.memberDiscountCents > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-caption text-muted-foreground">已享会员寄养折扣</span>
                      <span className="tabular text-body font-medium text-success">
                        ¥{(preview.memberDiscountCents / 100).toFixed(2)}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-caption text-muted-foreground">押金抵充</span>
                    <span className="tabular text-body font-medium text-success">-¥{(preview.depositUsedCents / 100).toFixed(2)}</span>
                  </div>
                  {preview.balanceRefundCents > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="text-caption text-muted-foreground">押金多退（退回余额）</span>
                      <span className="tabular text-body font-medium text-info">+¥{(preview.balanceRefundCents / 100).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="my-1 border-t border-border/60" />
                  <div className="flex items-center justify-between">
                    <span className="text-body font-medium">需补付</span>
                    <span className={cn("tabular text-title font-semibold", preview.payableCents > 0 ? "text-primary" : "text-success")}>
                      {preview.payableCents > 0 ? `¥${(preview.payableCents / 100).toFixed(2)}` : "已结清"}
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
