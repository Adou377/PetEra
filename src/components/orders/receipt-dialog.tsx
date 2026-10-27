"use client";

// 电子小票（P0-1）：窄版小票卡片，结算后弹出 / 订单中心可再次查看。
// 单机版无打印机，消费者主要通过截图获取，因此版面按手机截图友好设计。
import { useState } from "react";
import { Check, ClipboardCopy, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import type { OrderReceipt } from "@/lib/contract/orders";

const METHOD_LABEL: Record<string, string> = {
  WECHAT: "微信",
  ALIPAY: "支付宝",
  CASH: "现金",
  BALANCE: "余额",
  DEPOSIT: "押金",
};

const yuan = (cents: number) => (cents / 100).toFixed(2);

function buildReceiptText(r: OrderReceipt): string {
  const lines: string[] = [];
  lines.push(r.storeName);
  if (r.storePhone) lines.push(`电话：${r.storePhone}`);
  lines.push("— 消费小票 —");
  lines.push(`单号：${r.orderNo}`);
  lines.push(`时间：${new Date(r.createdAt).toLocaleString("zh-CN")}`);
  if (r.staffName) lines.push(`销售员：${r.staffName}`);
  lines.push(`顾客：${r.memberName ?? "散客"}${r.memberPhone ? `（${r.memberPhone}）` : ""}`);
  lines.push("———————————");
  for (const i of r.items) {
    lines.push(`${i.name}${i.spec ? `（${i.spec}）` : ""} ×${i.quantity}`);
    lines.push(`  ¥${yuan(i.unitCents)}  小计 ¥${yuan(i.subtotalCents)}`);
  }
  lines.push("———————————");
  lines.push(`原价：¥${yuan(r.totalCents)}`);
  if (r.discountCents > 0) lines.push(`优惠：-¥${yuan(r.discountCents)}`);
  if (r.couponName) lines.push(`优惠券：${r.couponName}`);
  if (r.waiveCents > 0) lines.push(`抹零：-¥${yuan(r.waiveCents)}`);
  lines.push(`实付：¥${yuan(r.actualCents)}`);
  for (const p of r.payments) {
    lines.push(`  ${METHOD_LABEL[p.method] ?? p.method} ¥${yuan(p.cents)}`);
  }
  if (r.memberName) {
    lines.push("———————————");
    if (r.balanceAfterCents != null) lines.push(`储值余额：¥${yuan(r.balanceAfterCents)}`);
    if (r.pointsEarned > 0) lines.push(`本次积分：+${r.pointsEarned}`);
    if (r.pointsBalanceAfter != null) lines.push(`可用积分：${r.pointsBalanceAfter}`);
  }
  lines.push("———————————");
  lines.push("感谢惠顾，欢迎再次光临！");
  return lines.join("\n");
}

export function ReceiptDialog({
  open,
  receipt,
  onOpenChange,
  onClosed,
}: {
  open: boolean;
  receipt: OrderReceipt | null;
  onOpenChange: (v: boolean) => void;
  // 关闭后回调：结算页用它清空购物车
  onClosed?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(buildReceiptText(receipt));
      setCopied(true);
      toast.success("小票文本已复制，可粘贴发送给顾客");
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("复制失败，请手动截图");
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) {
          setCopied(false);
          onClosed?.();
        }
      }}
    >
      <DialogContent className="max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>电子小票</DialogTitle>
          <DialogDescription>可截图或复制文本发送给顾客</DialogDescription>
        </DialogHeader>

        {receipt && (
          <div className="mx-auto w-full max-w-[300px] rounded-xl border border-dashed border-border/80 bg-white p-4 text-[12px] leading-relaxed text-neutral-900 shadow-sm">
            <div className="text-center">
              <div className="text-[15px] font-semibold">{receipt.storeName}</div>
              {receipt.storePhone && (
                <div className="mt-0.5 text-neutral-500">{receipt.storePhone}</div>
              )}
              <div className="mt-1 text-neutral-400">消费小票</div>
            </div>

            <div className="my-2 border-t border-dashed border-neutral-300" />

            <div className="space-y-0.5 text-neutral-600">
              <div className="flex justify-between gap-2">
                <span>单号</span>
                <span className="tabular">{receipt.orderNo}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>时间</span>
                <span className="tabular">
                  {new Date(receipt.createdAt).toLocaleString("zh-CN", {
                    month: "2-digit",
                    day: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              {receipt.staffName && (
                <div className="flex justify-between gap-2">
                  <span>销售员</span>
                  <span>{receipt.staffName}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span>顾客</span>
                <span>
                  {receipt.memberName ?? "散客"}
                  {receipt.memberPhone ? `（${receipt.memberPhone}）` : ""}
                </span>
              </div>
            </div>

            <div className="my-2 border-t border-dashed border-neutral-300" />

            <div className="space-y-1">
              {receipt.items.map((i, idx) => (
                <div key={`${i.name}-${idx}`} className="flex justify-between gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{i.name}</span>
                    {i.spec && (
                      <span className="block truncate text-[11px] text-neutral-400">
                        {i.spec}
                      </span>
                    )}
                  </span>
                  <span className="tabular shrink-0 text-right">
                    <span className="block text-[11px] text-neutral-400">
                      ¥{yuan(i.unitCents)} ×{i.quantity}
                    </span>
                    <span className="block">¥{yuan(i.subtotalCents)}</span>
                  </span>
                </div>
              ))}
            </div>

            <div className="my-2 border-t border-dashed border-neutral-300" />

            <div className="space-y-0.5">
              <div className="flex justify-between">
                <span className="text-neutral-500">原价</span>
                <span className="tabular">¥{yuan(receipt.totalCents)}</span>
              </div>
              {receipt.discountCents > 0 && (
                <div className="flex justify-between">
                  <span className="text-neutral-500">优惠</span>
                  <span className="tabular">-¥{yuan(receipt.discountCents)}</span>
                </div>
              )}
              {receipt.couponName && (
                <div className="flex justify-between">
                  <span className="text-neutral-500">优惠券</span>
                  <span>{receipt.couponName}</span>
                </div>
              )}
              {receipt.waiveCents > 0 && (
                <div className="flex justify-between">
                  <span className="text-neutral-500">抹零</span>
                  <span className="tabular">-¥{yuan(receipt.waiveCents)}</span>
                </div>
              )}
              <div className="flex justify-between text-[13px] font-semibold">
                <span>实付</span>
                <span className="tabular">¥{yuan(receipt.actualCents)}</span>
              </div>
              {receipt.payments.map((p, idx) => (
                <div key={`${p.method}-${idx}`} className="flex justify-between text-neutral-500">
                  <span className="pl-2">{METHOD_LABEL[p.method] ?? p.method}</span>
                  <span className="tabular">¥{yuan(p.cents)}</span>
                </div>
              ))}
            </div>

            {receipt.memberName && (
              <>
                <div className="my-2 border-t border-dashed border-neutral-300" />
                <div className="space-y-0.5">
                  {receipt.balanceAfterCents != null && (
                    <div className="flex justify-between">
                      <span className="text-neutral-500">储值余额</span>
                      <span className="tabular">¥{yuan(receipt.balanceAfterCents)}</span>
                    </div>
                  )}
                  {receipt.pointsEarned > 0 && (
                    <div className="flex justify-between">
                      <span className="text-neutral-500">本次积分</span>
                      <span className="tabular">+{receipt.pointsEarned}</span>
                    </div>
                  )}
                  {receipt.pointsBalanceAfter != null && (
                    <div className="flex justify-between">
                      <span className="text-neutral-500">可用积分</span>
                      <span className="tabular">{receipt.pointsBalanceAfter}</span>
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="my-2 border-t border-dashed border-neutral-300" />
            <div className="text-center text-[11px] text-neutral-400">
              感谢惠顾，欢迎再次光临！
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => onOpenChange(false)}>
            <X className="h-3.5 w-3.5" />
            关闭
          </Button>
          <Button className="flex-1" onClick={() => void copy()}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
            {copied ? "已复制" : "复制文本"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
