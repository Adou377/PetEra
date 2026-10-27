"use client";

import { useTransition, useState } from "react";
import { motion } from "motion/react";
import { Check, Wallet, X } from "lucide-react";
import { deriveLevel, pointsToNextLevel } from "@/lib/member-level";
import { availablePoints, expiringSoonPoints } from "@/lib/points";
import { springDefault } from "@/lib/design/motion";
import { springSuccess } from "@/lib/design/motion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { addBalanceAction } from "@/app/(app)/members/actions";
import type { MemberDetail } from "./member-detail-sheet";

export function MemberAssets({ member }: { member: MemberDetail }) {
  const level = deriveLevel(member.growthValue);
  const { nextLevel, distance } = pointsToNextLevel(member.growthValue);
  const batches = member.pointsBatches.map((b) => ({
    id: b.id,
    remainingPoints: b.remainingPoints,
    expiresAt: new Date(b.expiresAt),
  }));
  const points = availablePoints(batches);
  const expiring = expiringSoonPoints(batches, 30);
  const [storageOpen, setStorageOpen] = useState(false);

  const cards: {
    label: string;
    value: string;
    accent: string;
    hint: string;
    action?: React.ReactNode;
  }[] = [
    {
      label: "当前等级",
      value: level.label,
      accent: "text-primary",
      hint:
        nextLevel
          ? `再积累 ${distance.toLocaleString()} 成长值升至 ${nextLevel.label}`
          : "已达最高等级",
    },
    {
      label: "累计成长值",
      value: member.growthValue.toLocaleString(),
      accent: "",
      hint: "终生累积，等级评定依据",
    },
    {
      label: "储值余额",
      value: `¥${member.balance.toLocaleString("zh-CN", { minimumFractionDigits: 2 })}`,
      accent: "text-primary",
      hint: "可用于订单支付，储值 1:1 计成长值",
      action: (
        <Button size="xs" variant="outline" onClick={() => setStorageOpen(true)}>
          <Wallet className="h-3 w-3" />
          储值
        </Button>
      ),
    },
    {
      label: "可用积分",
      value: points.toLocaleString(),
      accent: "",
      hint: "12 个月滚动有效期",
    },
    {
      label: "即将过期积分",
      value: expiring.toLocaleString(),
      accent: expiring > 0 ? "text-warning" : "text-success",
      hint: "未来 30 天内到期",
    },
  ];

  return (
    <div className="space-y-4">
      <StorageDialog
        open={storageOpen}
        memberId={member.id}
        memberName={member.name}
        onOpenChange={setStorageOpen}
        onDone={() => {
          setStorageOpen(false);
          toast.success("储值成功");
          // 通知父级刷新会员详情
          window.dispatchEvent(
            new CustomEvent("member-changed", { detail: { memberId: member.id } })
          );
        }}
      />
      {/* 等级进度 */}
      <div className="rounded-xl border border-border/60 bg-card p-5">
        <div className="flex items-center justify-between">
          <div className="text-label text-muted-foreground">会员等级</div>
          <motion.span
            key={level.key}
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={springDefault}
            className="rounded-lg bg-primary-soft px-3 py-1 text-body font-semibold text-primary"
          >
            {level.label}
          </motion.span>
        </div>

        {/* 等级进度条 */}
        <div className="mt-4">
          <div className="relative h-2 overflow-hidden rounded-full bg-secondary">
            <motion.div
              key={level.key}
              initial={{ width: 0 }}
              animate={{
                width: `${Math.min(100, (member.growthValue / 5000) * 100)}%`,
              }}
              transition={springSuccess}
              className="absolute inset-y-0 left-0 rounded-full bg-primary"
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-caption text-muted-foreground">
            <span>成长值 {member.growthValue.toLocaleString()}</span>
            {nextLevel ? (
              <span>
                距 {nextLevel.label} 还差 {distance.toLocaleString()}
              </span>
            ) : (
              <span>已达最高等级 🎉</span>
            )}
          </div>
        </div>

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
            <div
              className={`tabular mt-1 text-title font-semibold ${card.accent}`}
            >
              {card.value}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {card.hint}
            </div>
            {card.action && <div className="mt-2">{card.action}</div>}
          </motion.div>
        ))}
      </div>

      {/* 积分批次 */}
      {member.pointsBatches.length > 0 && (
        <div className="rounded-xl border border-border/60 bg-card">
          <div className="px-4 py-3 text-label text-muted-foreground">
            积分批次
          </div>
          <div className="divide-y divide-border/50">
            {member.pointsBatches.map((batch) => {
              const expired = new Date(batch.expiresAt) <= new Date();
              return (
                <div
                  key={batch.id}
                  className="flex items-center justify-between px-4 py-2.5"
                >
                  <div>
                    <div className="tabular text-body">
                      {batch.remainingPoints.toLocaleString()} 积分
                    </div>
                    <div className="text-caption text-muted-foreground">
                      获得于 {new Date(batch.createdAt).toLocaleDateString("zh-CN")}
                    </div>
                  </div>
                  <div
                    className={`text-caption ${
                      expired ? "text-destructive" : "text-muted-foreground"
                    }`}
                  >
                    {expired
                      ? "已过期"
                      : `${new Date(batch.expiresAt).toLocaleDateString("zh-CN")} 到期`}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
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
  onDone: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [remark, setRemark] = useState("");
  const [pending, startTransition] = useTransition();

  const submit = () => {
    const yuan = parseFloat(amount);
    if (Number.isNaN(yuan) || yuan <= 0) return toast.error("请输入储值金额");

    startTransition(async () => {
      const r = await addBalanceAction({
        memberId,
        amountCents: Math.round(yuan * 100),
        remark: remark.trim() || undefined,
      });
      if (r.ok) {
        onDone();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>储值 · {memberName}</DialogTitle>
          <DialogDescription>
            储值 1:1 增加成长值，不产生可用积分（§2.3 路径A）
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>储值金额（元）</Label>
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
            <Label>备注（选填）</Label>
            <Textarea
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="如：充值活动"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button onClick={submit} disabled={pending}>
              <Check className="h-4 w-4" />
              {pending ? "储值中…" : "确认储值"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
