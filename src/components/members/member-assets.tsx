"use client";

import { useEffect, useState, useTransition } from "react";
import { motion } from "motion/react";
import { Copy, CreditCard, Ticket, Wallet } from "lucide-react";
import { springDefault } from "@/lib/design/motion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { FormActions } from "@/components/ui/form-actions";
import { formatCents } from "@/lib/format";
import { toast } from "sonner";
import {
  addBalanceAction,
  previewRefundCard,
  refundCard,
} from "@/app/(app)/members/actions";
import type { CardRefundPreview } from "@/app/(app)/members/actions";
import type { MemberDetail } from "./member-detail-sheet";
import { cn } from "@/lib/utils";
import { BenefitRibbon, getBenefitRibbon } from "./benefit-ribbon";
import { LevelBadge } from "./level-badge";

const REFUND_METHOD_OPTIONS = [
  { value: "CASH", label: "现金" },
  { value: "WECHAT", label: "微信" },
  { value: "ALIPAY", label: "支付宝" },
];

export function MemberAssets({ member }: { member: MemberDetail }) {
  const level = member.level;
  const nextLevel = member.nextLevel;
  const hasRibbon = Boolean(getBenefitRibbon(member.benefitStatus));
  const [storageOpen, setStorageOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);

  const notifyChanged = () => {
    window.dispatchEvent(
      new CustomEvent("member-changed", { detail: { memberId: member.id } })
    );
  };

  const cards: {
    label: string;
    value: string;
    accent: string;
    hint: string;
    action?: React.ReactNode;
  }[] = [
    {
      label: "储值余额",
      value: `¥${member.balance.toFixed(2)}`,
      accent: "text-primary-ink",
      hint:
        member.giftBalance > 0
          ? `含赠送金 ¥${member.giftBalance.toFixed(2)}，消费时优先扣减`
          : "余额永久可用，退款按门店规则结算",
      action: (
        <Button size="xs" variant="outline" onClick={() => setStorageOpen(true)}>
          <Wallet className="h-3 w-3" />
          储值
        </Button>
      ),
    },
    {
      label: "累计已省",
      value: `¥${member.accumulatedDiscount.toFixed(2)}`,
      accent: "",
      hint: "会员价累计优惠，退卡时可能按规则扣回",
    },
  ];

  return (
    <div className="space-y-4">
      <StorageDialog
        open={storageOpen}
        memberId={member.id}
        memberName={member.name}
        onOpenChange={setStorageOpen}
        onDone={(message) => {
          setStorageOpen(false);
          toast.success(message);
          notifyChanged();
        }}
      />
      <RefundCardDialog
        open={refundOpen}
        memberId={member.id}
        onOpenChange={setRefundOpen}
        onDone={(message) => {
          setRefundOpen(false);
          toast.success(message);
          notifyChanged();
        }}
      />

      {/* 会员权益 */}
      <div className="relative overflow-hidden rounded-xl border border-border/60 bg-card p-5">
        <BenefitRibbon status={member.benefitStatus} />
        <div
          className={cn(
            "flex items-center justify-between",
            hasRibbon && "pl-10"
          )}
        >
          <div className="text-label text-muted-foreground">会员等级</div>
          <div className="flex items-center gap-2">
            <motion.span
              key={`${level.key}:${member.levelRank}`}
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={springDefault}
            >
              <LevelBadge
                level={level.key}
                label={level.label}
                family={member.levelFamily}
                craft={member.levelCraft}
                mix={member.levelMix}
                total={member.levelTotal}
                rank={member.levelRank}
                variant="full"
              />
            </motion.span>
          </div>
        </div>

        <div className="mt-4 space-y-1.5 text-caption text-muted-foreground">
          <div>
            {member.memberExpiresAt
              ? `权益到期 ${new Date(member.memberExpiresAt).toLocaleDateString("zh-CN")}`
              : "按普通会员权益展示"}
            {member.lastRechargeAt &&
              ` · 上次充值 ${new Date(member.lastRechargeAt).toLocaleDateString("zh-CN")}`}
          </div>
          {member.benefitReason && (
            <div className="text-warning">{member.benefitReason}</div>
          )}
          <div>
            {nextLevel
              ? `下次单笔充值满 ¥${formatCents(nextLevel.rechargeThreshold)} 可升至 ${nextLevel.label}`
              : "已达最高等级"}
            {member.renewRequireLevelThreshold &&
              level.renewThreshold > 0 &&
              ` · 单笔充值满 ¥${formatCents(level.renewThreshold)} 可保级`}
          </div>
        </div>

        {/* 折扣 */}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-secondary/70 px-3 py-2 text-center">
            <div className="text-caption text-muted-foreground">服务折扣</div>
            <div className="tabular text-body font-semibold">
              {level.serviceDiscount < 1
                ? `${(level.serviceDiscount * 10).toFixed(1)} 折`
                : "无折扣"}
            </div>
          </div>
          <div className="rounded-lg bg-secondary/70 px-3 py-2 text-center">
            <div className="text-caption text-muted-foreground">商品折扣</div>
            <div className="tabular text-body font-semibold">
              {level.productDiscount < 1
                ? `${(level.productDiscount * 10).toFixed(1)} 折`
                : "无折扣"}
            </div>
          </div>
        </div>

        {/* 退卡入口 */}
        {member.balance > 0 && (
          <div className="mt-4 flex justify-end">
            <Button
              size="xs"
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() => setRefundOpen(true)}
            >
              <CreditCard className="h-3 w-3" />
              退卡
            </Button>
          </div>
        )}
      </div>

      {/* 资产卡片 */}
      <div className="grid grid-cols-2 gap-3">
        {cards.map((card, i) => (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...springDefault, delay: i * 0.04 }}
            className="rounded-xl border border-border/60 bg-card p-4"
          >
            <div className="text-caption text-muted-foreground">{card.label}</div>
            <div className={`tabular mt-1 text-title font-semibold ${card.accent}`}>
              {card.value}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">{card.hint}</div>
            {card.action && <div className="mt-2">{card.action}</div>}
          </motion.div>
        ))}
      </div>

      {/* 优惠券：可用 / 已用 / 已过期或作废 */}
      <MemberCoupons coupons={member.coupons} />
    </div>
  );
}

function MemberCoupons({ coupons }: { coupons: MemberDetail["coupons"] }) {
  const groups = [
    {
      key: "AVAILABLE",
      label: "可用",
      list: coupons.filter((c) => c.status === "AVAILABLE"),
    },
    {
      key: "USED",
      label: "已用",
      list: coupons.filter((c) => c.status === "USED"),
    },
    {
      key: "ENDED",
      label: "已过期 / 已作废",
      list: coupons.filter((c) => c.status === "EXPIRED" || c.status === "CANCELLED"),
    },
  ];
  if (coupons.length === 0) {
    return (
      <div className="rounded-xl border border-border/60 bg-card p-4 text-caption text-muted-foreground">
        该会员暂无优惠券。
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-border/60 bg-card p-4">
      <div className="mb-2 flex items-center gap-1.5 text-label text-muted-foreground">
        <Ticket className="h-3.5 w-3.5" />
        优惠券
      </div>
      <div className="space-y-3">
        {groups.map((group) =>
          group.list.length === 0 ? null : (
            <div key={group.key}>
              <div className="mb-1.5 text-caption text-muted-foreground">
                {group.label}（{group.list.length}）
              </div>
              <div className="space-y-1">
                {group.list.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-secondary/50 px-3 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-body">
                        {c.templateName} ·{" "}
                        {c.type === "FIXED_AMOUNT"
                          ? `减 ¥${c.value.toFixed(2)}`
                          : `${(c.value / 10).toFixed(1).replace(/\.0$/, "")}折`}
                        {c.threshold > 0 ? `（满 ¥${c.threshold.toFixed(0)}）` : ""}
                      </div>
                      <div className="tabular text-[11px] text-muted-foreground">
                        券码 {c.code} · 有效期至 {new Date(c.expiresAt).toLocaleDateString("zh-CN")}
                      </div>
                    </div>
                    {c.status === "AVAILABLE" ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          void navigator.clipboard.writeText(c.code);
                          toast.success(`已复制券码 ${c.code}`);
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        复制
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

function StorageDialog({
  open,
  memberId,
  memberName,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  memberId: string;
  memberName: string;
  onOpenChange: (v: boolean) => void;
  onDone: (message: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [gift, setGift] = useState("");
  const [remark, setRemark] = useState("");
  const [pending, startTransition] = useTransition();

  const submit = () => {
    const yuan = parseFloat(amount);
    if (Number.isNaN(yuan) || yuan <= 0) return toast.error("请输入储值金额");
    const giftYuan = gift.trim() ? parseFloat(gift) : 0;
    if (Number.isNaN(giftYuan) || giftYuan < 0) return toast.error("赠送金金额不合法");

    startTransition(async () => {
      const r = await addBalanceAction({
        memberId,
        amountCents: Math.round(yuan * 100),
        giftCents: giftYuan > 0 ? Math.round(giftYuan * 100) : undefined,
        remark: remark.trim() || undefined,
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      const parts = [`储值成功，当前 ${r.levelLabel}`];
      if (r.levelChanged && r.previousLevel !== r.memberLevel) {
        parts.push(`等级已从 ${r.previousLevelLabel} 变更`);
      }
      if (r.memberExpiresAt) {
        parts.push(`权益到期 ${new Date(r.memberExpiresAt).toLocaleDateString("zh-CN")}`);
      }
      parts.push(`余额 ¥${r.newBalance.toFixed(2)}`);
      onDone(parts.join(" · "));
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle hint="单笔充值本金决定会员等级；有效期内充值会顺延到期日">
            储值 · {memberName}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>充值本金（元）</Label>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.01}
              autoFocus
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="tabular"
            />
          </div>
          <div>
            <Label>赠送金（元，选填）</Label>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.01}
              value={gift}
              onChange={(e) => setGift(e.target.value)}
              placeholder="0.00"
              className="tabular"
            />
          </div>
          <div>
            <Label>备注（选填）</Label>
            <Textarea
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="如：充值活动"
            />
          </div>
          <FormActions
            className="pt-1"
            onCancel={() => onOpenChange(false)}
            onSubmit={submit}
            pending={pending}
            submitLabel="确认储值"
            pendingLabel="储值中…"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RefundCardDialog({
  open,
  memberId,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  memberId: string;
  onOpenChange: (v: boolean) => void;
  onDone: (message: string) => void;
}) {
  const [preview, setPreview] = useState<CardRefundPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [method, setMethod] = useState("CASH");
  const [remark, setRemark] = useState("");
  const [pending, startTransition] = useTransition();

  // 打开时拉取退卡预览（扣减规则由门店配置决定）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void previewRefundCard(memberId)
      .then((r) => {
        if (cancelled) return;
        if (r.ok) setPreview(r.data);
        else setError(r.error);
      })
      .catch(() => {
        if (!cancelled) setError("退卡预览加载失败");
      });
    return () => {
      cancelled = true;
    };
  }, [open, memberId]);

  const submit = () => {
    startTransition(async () => {
      const r = await refundCard({
        memberId,
        refundMethod: method as "CASH" | "WECHAT" | "ALIPAY",
        remark: remark.trim() || undefined,
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      onDone(`退卡成功，实退 ¥${formatCents(r.refundCents)}`);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) {
          setPreview(null);
          setError(null);
          setRemark("");
        }
        onOpenChange(v);
      }}
    >
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle hint="退卡后余额清零、会员等级注销，操作不可撤销">退卡结算</DialogTitle>
        </DialogHeader>
        {error ? (
          <p className="text-caption text-destructive">{error}</p>
        ) : preview ? (
          <div className="space-y-4">
            <div className="space-y-2 rounded-lg bg-secondary/60 px-3 py-2.5 text-caption">
              <Row label="当前余额" value={`¥${formatCents(preview.balanceCents)}`} />
              {preview.giftBalanceCents > 0 && (
                <Row
                  label="其中赠送金"
                  value={`-¥${formatCents(preview.giftDeductedCents)}`}
                />
              )}
              {preview.discountDeductedCents > 0 && (
                <Row
                  label="扣回已享折扣"
                  value={`-¥${formatCents(preview.discountDeductedCents)}`}
                />
              )}
              {preview.feeDeductedCents > 0 && (
                <Row label="退卡手续费" value={`-¥${formatCents(preview.feeDeductedCents)}`} />
              )}
              <div className="flex items-center justify-between border-t border-border/50 pt-2 text-body font-semibold text-primary-ink">
                <span>应退金额</span>
                <span className="tabular">¥{formatCents(preview.refundCents)}</span>
              </div>
            </div>
            <div>
              <Label>退款方式</Label>
              <SelectField
                value={method}
                onValueChange={setMethod}
                options={REFUND_METHOD_OPTIONS}
                className="w-full"
              />
            </div>
            <div>
              <Label>备注（选填）</Label>
              <Textarea
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="如：会员主动退卡"
              />
            </div>
            <FormActions
              className="pt-1"
              onCancel={() => onOpenChange(false)}
              onSubmit={submit}
              pending={pending}
              submitVariant="destructive"
              submitLabel="确认退卡"
              pendingLabel="处理中…"
              submitDisabled={preview.refundCents < 0}
            />
          </div>
        ) : (
          <div className="py-4 text-caption text-muted-foreground">正在计算…</div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}
