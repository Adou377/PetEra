"use client";

// 散客订单转会员：补建会员档案（或按手机号关联现有会员）并绑定该订单。
// 只做档案关联，不追溯会员折扣；如需等级权益，转化后在会员管理中储值开通。
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { UserPlus, X } from "lucide-react";
import { convertOrderToMember } from "@/app/(app)/orders/actions";
import type { ConvertOrderToMemberData } from "@/lib/contract/orders";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { Button } from "@/components/ui/button";

export function ConvertMemberDialog({
  open,
  orderId,
  orderNo,
  onOpenChange,
  onConverted,
}: {
  open: boolean;
  orderId: string;
  orderNo: string;
  onOpenChange: (v: boolean) => void;
  onConverted: (data: ConvertOrderToMemberData) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const reset = () => {
    setError(null);
    setPhoneError(null);
    setNameError(null);
  };

  const handleOpenChange = (v: boolean) => {
    if (!v) reset();
    onOpenChange(v);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    const name = String(formData.get("name") ?? "").trim();
    const phone = String(formData.get("phone") ?? "").trim();
    reset();

    startTransition(async () => {
      const r = await convertOrderToMember({
        orderId,
        name,
        phone,
        wechat: String(formData.get("wechat") ?? "").trim() || undefined,
        birthday: String(formData.get("birthday") ?? "") || undefined,
        remark: String(formData.get("remark") ?? "").trim() || undefined,
      });

      if (!r.ok) {
        setError(r.error);
        setPhoneError(r.fieldErrors?.phone?.[0] ?? null);
        setNameError(r.fieldErrors?.name?.[0] ?? null);
        return;
      }

      toast.success(
        r.data.linkedExisting
          ? `手机号已是会员，订单 ${orderNo} 已关联到「${r.data.memberName}」`
          : `订单 ${orderNo} 已转为会员「${r.data.memberName}」`
      );
      onConverted(r.data);
      handleOpenChange(false);
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle hint={`散客订单 ${orderNo} 结算后补建 / 关联会员档案，不追溯会员折扣`}>
            转为会员
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-lg border border-primary/25 bg-primary-soft/50 px-3 py-2 text-caption leading-relaxed text-muted-foreground">
            新建会员档案并关联本单，订单金额与支付记录保持不变；若手机号已是会员，将直接关联现有档案。转化后可在
            <span className="font-medium text-primary-ink">会员管理</span>
            中为其储值，开通会员等级与折扣权益。
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="cm-name">姓名</Label>
              <Input
                id="cm-name"
                name="name"
                placeholder="新建会员时必填"
              />
              {nameError && <p className="mt-1 text-caption text-destructive">{nameError}</p>}
            </div>
            <div>
              <Label htmlFor="cm-phone">手机号 *</Label>
              <Input
                id="cm-phone"
                name="phone"
                placeholder="13800138000"
                required
                inputMode="tel"
                autoFocus
              />
              {phoneError && (
                <p className="mt-1 text-caption text-destructive">{phoneError}</p>
              )}
            </div>
            <div>
              <Label htmlFor="cm-wechat">微信</Label>
              <Input id="cm-wechat" name="wechat" placeholder="微信号（选填）" />
            </div>
            <div>
              <Label htmlFor="cm-birthday">生日</Label>
              <DatePicker id="cm-birthday" name="birthday" clearable />
            </div>
          </div>
          <div>
            <Label htmlFor="cm-remark">备注</Label>
            <Textarea id="cm-remark" name="remark" placeholder="备注信息（选填）" />
          </div>

          {error && !phoneError && !nameError && (
            <p className="text-sm text-destructive">{error}</p>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => handleOpenChange(false)}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button type="submit" disabled={pending}>
              <UserPlus className="h-4 w-4" />
              {pending ? "处理中…" : "确认转为会员"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
