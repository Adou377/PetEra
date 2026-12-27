"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { DatePicker } from "@/components/ui/date-picker";
import { updateMember } from "@/app/(app)/members/actions";
import { toast } from "sonner";
import type { MemberDetail } from "./member-detail-sheet";

export function MemberEditForm({
  member,
  onDone,
}: {
  member: MemberDetail;
  onDone: () => void;
}) {
  const [form, setForm] = useState({
    name: member.name,
    phone: member.phone,
    wechat: member.wechat ?? "",
    birthday: member.birthday ? member.birthday.slice(0, 10) : "",
    gender: member.gender ?? "",
    remark: member.remark ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (k: keyof typeof form, v: string) =>
    setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError("姓名必填");
      return;
    }
    if (!form.phone.trim()) {
      setError("手机号必填");
      return;
    }

    setSaving(true);
    setError(null);
    const result = await updateMember({
      memberId: member.id,
      name: form.name.trim(),
      phone: form.phone.trim(),
      wechat: form.wechat.trim() || null,
      birthday: form.birthday || null,
      gender: (form.gender || null) as "MALE" | "FEMALE" | null,
      remark: form.remark.trim() || null,
    });
    setSaving(false);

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

    toast.success("会员档案已更新");
    // 详情抽屉监听 member-changed 事件重新拉取
    window.dispatchEvent(
      new CustomEvent("member-changed", { detail: { memberId: member.id } })
    );
    onDone();
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-xl border border-primary/30 bg-card p-4"
    >
      <div className="text-label font-medium text-foreground">编辑会员档案</div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="edit-name">姓名 *</Label>
          <Input
            id="edit-name"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="会员姓名"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-phone">手机号 *</Label>
          <Input
            id="edit-phone"
            value={form.phone}
            onChange={(e) => set("phone", e.target.value)}
            placeholder="13800138000"
            inputMode="tel"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-wechat">微信</Label>
          <Input
            id="edit-wechat"
            value={form.wechat}
            onChange={(e) => set("wechat", e.target.value)}
            placeholder="微信号"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-birthday">生日</Label>
          <DatePicker
            id="edit-birthday"
            value={form.birthday}
            onChange={(v) => set("birthday", v)}
            clearable
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-gender">性别</Label>
          <SelectField
            id="edit-gender"
            value={form.gender}
            onValueChange={(v) => set("gender", v)}
            placeholder="未设置"
            options={[
              { value: "MALE", label: "男" },
              { value: "FEMALE", label: "女" },
            ]}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="edit-remark">备注</Label>
        <Textarea
          id="edit-remark"
          value={form.remark}
          onChange={(e) => set("remark", e.target.value)}
          placeholder="备注信息"
        />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          <X className="h-4 w-4" />
          取消
        </Button>
        <Button type="submit" disabled={saving}>
          <Check className="h-4 w-4" />
          {saving ? "保存中…" : "保存修改"}
        </Button>
      </div>
    </form>
  );
}
