"use client";

import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createMember } from "@/app/(app)/members/actions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { Check, X } from "lucide-react";
import { toast } from "sonner";

export function NewMemberDialog() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const open = searchParams.get("new") === "1";
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setError(null);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("new");
    router.replace(`/members${params.toString() ? `?${params}` : ""}`);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    setError(null);

    startTransition(async () => {
      const result = await createMember({
        name: String(formData.get("name") ?? ""),
        phone: String(formData.get("phone") ?? ""),
        wechat: String(formData.get("wechat") ?? "") || undefined,
        birthday: String(formData.get("birthday") ?? "") || undefined,
        gender: (formData.get("gender") as "MALE" | "FEMALE" | undefined) || undefined,
        remark: String(formData.get("remark") ?? "") || undefined,
      });

      if (result.fieldErrors?.name) {
        setError(result.fieldErrors.name[0]);
        return;
      }
      if (result.fieldErrors?.phone) {
        setError(result.fieldErrors.phone[0]);
        return;
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success("会员创建成功");
      router.refresh();
      close();
    });
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建会员</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="m-name">姓名 *</Label>
              <Input id="m-name" name="name" placeholder="会员姓名" required />
            </div>
            <div>
              <Label htmlFor="m-phone">手机号 *</Label>
              <Input
                id="m-phone"
                name="phone"
                placeholder="13800138000"
                required
                inputMode="tel"
              />
            </div>
            <div>
              <Label htmlFor="m-wechat">微信</Label>
              <Input id="m-wechat" name="wechat" placeholder="微信号" />
            </div>
            <div>
              <Label htmlFor="m-birthday">生日</Label>
              <DateField id="m-birthday" name="birthday" clearable />
            </div>
          </div>
          <div>
            <Label htmlFor="m-remark">备注</Label>
            <Textarea id="m-remark" name="remark" placeholder="备注信息" />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button type="submit" disabled={pending}>
              <Check className="h-4 w-4" />
              {pending ? "创建中…" : "创建会员"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
