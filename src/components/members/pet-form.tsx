"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { DatePicker } from "@/components/ui/date-picker";
import { createPet } from "@/app/(app)/members/actions";
import { useMemberDetailStore } from "@/stores/member-detail";
import { toast } from "sonner";

export function PetForm({
  memberId,
  onDone,
}: {
  memberId: string;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const closeDetail = useMemberDetailStore((s) => s.closeDetail);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);

    startTransition(async () => {
      const result = await createPet({
        memberId,
        name: String(formData.get("name") ?? ""),
        breed: String(formData.get("breed") ?? "") || undefined,
        gender: (formData.get("gender") as "MALE" | "FEMALE" | "UNKNOWN") || undefined,
        birthday: String(formData.get("birthday") ?? "") || undefined,
        weight: String(formData.get("weight") ?? "") || undefined,
        isNeutered: formData.get("isNeutered") === "on",
        allergies: String(formData.get("allergies") ?? "") || undefined,
        notes: String(formData.get("notes") ?? "") || undefined,
      });

      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success("宠物已添加");
      closeDetail();
      onDone();
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-xl border border-primary/30 bg-card p-4"
    >
      <div className="text-label font-medium text-foreground">添加宠物</div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="pet-name">昵称 *</Label>
          <Input id="pet-name" name="name" placeholder="如：豆豆" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pet-breed">品种</Label>
          <Input id="pet-breed" name="breed" placeholder="如：柯基" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pet-birthday">生日</Label>
          <DatePicker id="pet-birthday" name="birthday" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pet-weight">体重 (kg)</Label>
          <Input id="pet-weight" name="weight" type="number" step="0.01" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pet-gender">性别</Label>
          <SelectField
            id="pet-gender"
            name="gender"
            defaultValue="UNKNOWN"
            options={[
              { value: "MALE", label: "公" },
              { value: "FEMALE", label: "母" },
              { value: "UNKNOWN", label: "未知" },
            ]}
          />
        </div>
        <div className="flex items-end space-y-1.5">
          <label className="flex items-center gap-2 pb-2 text-body">
            <input
              type="checkbox"
              name="isNeutered"
              className="h-4 w-4 accent-[#ff8a5b]"
            />
            已绝育
          </label>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pet-allergies">过敏史</Label>
        <Input id="pet-allergies" name="allergies" placeholder="如：对鸡肉过敏" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pet-notes">备注</Label>
        <Textarea id="pet-notes" name="notes" placeholder="其他说明" />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          <X className="h-4 w-4" />
          取消
        </Button>
        <Button type="submit" disabled={pending}>
          <Check className="h-4 w-4" />
          {pending ? "保存中…" : "保存宠物"}
        </Button>
      </div>
    </form>
  );
}
