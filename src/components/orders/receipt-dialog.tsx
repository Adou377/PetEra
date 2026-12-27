"use client";

// 电子小票（P0-1）：窄版小票卡片，结算后弹出 / 订单中心可再次查看。
// 单机版无打印机，消费者主要通过截图获取，因此版面按手机截图友好设计。
import { useState } from "react";
import { Check, ClipboardCopy, UserPlus, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatCents } from "@/lib/format";
import { toast } from "sonner";
import type { OrderReceipt, ConvertOrderToMemberData } from "@/lib/contract/orders";
import { ConvertMemberDialog } from "./convert-member-dialog";

const METHOD_LABEL: Record<string, string> = {
  WECHAT: "微信",
  ALIPAY: "支付宝",
  CASH: "现金",
  // 与底部「储值余额」区分：这里表示本单的支付方式，而非账户剩余
  BALANCE: "储值支付",
  DEPOSIT: "押金",
};

// 手机号隐私展示：长号保留前 3 后 4，短号一律脱敏，避免明文暴露
function maskPhone(phone: string): string {
  if (!phone) return phone;
  if (phone.length <= 4) return "*".repeat(phone.length);
  const head = phone.length >= 11 ? 3 : 2;
  const tail = phone.length >= 11 ? 4 : 1;
  return `${phone.slice(0, head)}${"*".repeat(phone.length - head - tail)}${phone.slice(-tail)}`;
}

// 截图版与复制文本版共用同一时间口径，避免两处展示不一致
function formatReceiptTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function buildReceiptText(r: OrderReceipt): string {
  const lines: string[] = [];
  lines.push(r.storeName);
  if (r.storePhone) lines.push(`电话：${r.storePhone}`);
  lines.push("———————————");
  lines.push(`单号：${r.orderNo}`);
  lines.push(`时间：${formatReceiptTime(r.createdAt)}`);
  if (r.staffName) lines.push(`销售员：${r.staffName}`);
  lines.push(`顾客：${r.memberName ?? "散客"}${r.memberPhone ? `（${maskPhone(r.memberPhone)}）` : ""}`);
  lines.push("———————————");
  for (const i of r.items) {
    lines.push(`${i.name}${i.spec ? `（${i.spec}）` : ""} ×${i.quantity}`);
    lines.push(`  ¥${formatCents(i.unitCents)}  小计 ¥${formatCents(i.subtotalCents)}`);
  }
  lines.push("———————————");
  lines.push(`原价：¥${formatCents(r.totalCents)}`);
  if (r.discountCents > 0) lines.push(`优惠：-¥${formatCents(r.discountCents)}`);
  if (r.couponName) lines.push(`优惠券：${r.couponName}`);
  if (r.waiveCents > 0) lines.push(`抹零：-¥${formatCents(r.waiveCents)}`);
  lines.push(`实付：¥${formatCents(r.actualCents)}`);
  for (const p of r.payments) {
    lines.push(`  ${METHOD_LABEL[p.method] ?? p.method} ¥${formatCents(p.cents)}`);
  }
  if (r.memberName) {
    lines.push("———————————");
    if (r.balanceAfterCents != null) lines.push(`储值余额：¥${formatCents(r.balanceAfterCents)}`);
  }
  lines.push("———————————");
  lines.push("感谢惠顾，欢迎再次光临！");
  return lines.join("\n");
}

export function ReceiptDialog({
  open,
  receipt,
  orderId,
  onOpenChange,
  onClosed,
  onConverted,
}: {
  open: boolean;
  receipt: OrderReceipt | null;
  // 订单 id：散客订单可转为会员（需与 receipt 对应）
  orderId?: string | null;
  onOpenChange: (v: boolean) => void;
  // 关闭后回调：结算页用它清空购物车
  onClosed?: () => void;
  // 转会员成功回调：回传更新后的小票，用于刷新展示
  onConverted?: (data: ConvertOrderToMemberData) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);

  // 统一关闭入口：无论点击关闭按钮还是 Esc 关闭，都触发 onClosed（结算页用于清空购物车）
  const handleOpenChange = (v: boolean) => {
    onOpenChange(v);
    if (!v) {
      setCopied(false);
      setConvertOpen(false);
      onClosed?.();
    }
  };

  // 散客订单（未关联会员）且已知订单 id 时才展示「转为会员」
  const canConvert = !!receipt && !receipt.memberName && !!orderId;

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
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="confirm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle hint="可截图或复制文本发送给顾客">电子小票</DialogTitle>
        </DialogHeader>

        {receipt && (
          <div className="mx-auto w-full max-w-[300px] rounded-xl border border-dashed border-border/80 bg-white p-4 text-[12px] leading-relaxed text-neutral-900 shadow-sm">
            <div className="text-center">
              <div className="text-[15px] font-semibold">{receipt.storeName}</div>
              {receipt.storePhone && (
                <div className="mt-0.5 text-neutral-500">{receipt.storePhone}</div>
              )}
            </div>

            <div className="my-2 border-t border-dashed border-neutral-300" />

            <div className="space-y-0.5 text-neutral-600">
              <div className="flex justify-between gap-2">
                <span>单号</span>
                <span className="tabular">{receipt.orderNo}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span>时间</span>
                <span className="tabular">{formatReceiptTime(receipt.createdAt)}</span>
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
                  {receipt.memberPhone ? `（${maskPhone(receipt.memberPhone)}）` : ""}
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
                      ¥{formatCents(i.unitCents)} ×{i.quantity}
                    </span>
                    <span className="block">¥{formatCents(i.subtotalCents)}</span>
                  </span>
                </div>
              ))}
            </div>

            <div className="my-2 border-t border-dashed border-neutral-300" />

            <div className="space-y-0.5">
              <div className="flex justify-between">
                <span className="text-neutral-500">原价</span>
                <span className="tabular">¥{formatCents(receipt.totalCents)}</span>
              </div>
              {receipt.discountCents > 0 && (
                <div className="flex justify-between">
                  <span className="text-neutral-500">优惠</span>
                  <span className="tabular">-¥{formatCents(receipt.discountCents)}</span>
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
                  <span className="tabular">-¥{formatCents(receipt.waiveCents)}</span>
                </div>
              )}
              <div className="flex justify-between text-[13px] font-semibold">
                <span>实付</span>
                <span className="tabular">¥{formatCents(receipt.actualCents)}</span>
              </div>
              {receipt.payments.length > 0 && (
                <div className="pt-1 text-[11px] text-neutral-400">支付方式</div>
              )}
              {receipt.payments.map((p, idx) => (
                <div key={`${p.method}-${idx}`} className="flex justify-between text-neutral-500">
                  <span className="pl-2">{METHOD_LABEL[p.method] ?? p.method}</span>
                  <span className="tabular">¥{formatCents(p.cents)}</span>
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
                      <span className="tabular">¥{formatCents(receipt.balanceAfterCents)}</span>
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

        <div className="space-y-2">
          {canConvert && (
            <Button className="w-full" onClick={() => setConvertOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              转为会员
            </Button>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => handleOpenChange(false)}>
              <X className="h-3.5 w-3.5" />
              关闭
            </Button>
            <Button className="flex-1" onClick={() => void copy()}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
              {copied ? "已复制" : "复制文本"}
            </Button>
          </div>
        </div>
      </DialogContent>

      {canConvert && orderId && receipt && (
        <ConvertMemberDialog
          open={convertOpen}
          orderId={orderId}
          orderNo={receipt.orderNo}
          onOpenChange={setConvertOpen}
          onConverted={(data) => onConverted?.(data)}
        />
      )}
    </Dialog>
  );
}
