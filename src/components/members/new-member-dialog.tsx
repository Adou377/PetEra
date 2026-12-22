"use client";

import { useState, useTransition } from "react";
import { createMember, createPet } from "@/app/(app)/members/actions";
import { DynamicFormDialog } from "@/components/ui/dynamic-form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/ui/date-picker";
import { Button } from "@/components/ui/button";
import { Check, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { PetFields } from "./pet-form";

// 宠物卡片自增 key：删除中间卡片不会影响其余卡片的受控状态
type PetCard = { key: number };

let petCardSeq = 0;

/**
 * 新建会员弹窗（受控组件）：header「新建会员」按钮与任意页面均可直接打开。
 * 会员表单 + 可选的多只宠物录入，一次提交完成，不再跳转会员中心分两步填写。
 */
export function NewMemberDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [petCards, setPetCards] = useState<PetCard[]>([]);

  const close = () => onOpenChange(false);

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setError(null);
      setPetCards([]);
    }
    onOpenChange(v);
  };

  const addPetCard = () => setPetCards((list) => [...list, { key: ++petCardSeq }]);
  const removePetCard = (key: number) =>
    setPetCards((list) => list.filter((p) => p.key !== key));

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    setError(null);

    // 逐张宠物卡片读取字段（各卡片字段同名，需按卡片作用域取值）
    const petInputs = Array.from(form.querySelectorAll<HTMLElement>("[data-pet-card]")).map(
      (card) => {
        const field = (name: string) =>
          card.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
            `[name="${name}"]`
          )?.value ?? "";
        return {
          name: field("name"),
          breed: field("breed") || undefined,
          gender: (field("gender") as "MALE" | "FEMALE" | "UNKNOWN") || undefined,
          birthday: field("birthday") || undefined,
          weight: field("weight") || undefined,
          isNeutered:
            card.querySelector<HTMLInputElement>('input[name="isNeutered"]')?.checked ??
            false,
          allergies: field("allergies") || undefined,
          notes: field("notes") || undefined,
        };
      }
    );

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
      if (result.error || !result.memberId) {
        setError(result.error ?? "会员创建失败");
        return;
      }

      // 会员创建成功后依次录入宠物，单只失败不中断其余宠物
      const memberId = result.memberId;
      let failed = 0;
      for (const pet of petInputs) {
        const petResult = await createPet({ memberId, ...pet });
        if (petResult.error) failed++;
      }

      // 通知已挂载的会员列表 / 详情抽屉刷新
      window.dispatchEvent(new CustomEvent("member-changed"));

      if (failed > 0) {
        toast.warning(`会员创建成功，但 ${failed} 只宠物添加失败，可在会员详情中重试`);
      } else if (petInputs.length > 0) {
        toast.success(`会员创建成功，已添加 ${petInputs.length} 只宠物`);
      } else {
        toast.success("会员创建成功");
      }
      handleOpenChange(false);
    });
  };

  return (
    <DynamicFormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="新建会员"
      hint="左侧填写会员档案；右侧可同时录入多只宠物，也可稍后在会员详情中补录"
      size="wide"
      formId="new-member-form"
      onSubmit={handleSubmit}
      /* 左栏固定：会员档案 */
      aside={
        <>
          <div className="space-y-1.5">
            <Label htmlFor="m-name">姓名 *</Label>
            <Input id="m-name" name="name" placeholder="会员姓名" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-phone">手机号 *</Label>
            <Input
              id="m-phone"
              name="phone"
              placeholder="13800138000"
              required
              inputMode="tel"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-wechat">微信</Label>
            <Input id="m-wechat" name="wechat" placeholder="微信号" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-birthday">生日</Label>
            <DatePicker id="m-birthday" name="birthday" clearable />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-remark">备注</Label>
            <Textarea id="m-remark" name="remark" placeholder="备注信息" />
          </div>
        </>
      }
      footer={
        <>
          <Button type="button" variant="ghost" onClick={close}>
            <X className="h-4 w-4" />
            取消
          </Button>
          {/* 操作条在表单外，通过 form 属性关联提交 */}
          <Button type="submit" form="new-member-form" disabled={pending}>
            <Check className="h-4 w-4" />
            {pending ? "创建中…" : "创建会员"}
          </Button>
        </>
      }
    >
      {/* 右栏：宠物录入区（可选，动态添加多只，超出高度时独立滚动） */}
      <div className="rounded-xl border border-border/60">
        <div className="flex items-center justify-between px-4 py-2.5">
          <span className="text-label font-medium text-foreground">
            宠物信息
            <span className="ml-1.5 font-normal text-muted-foreground">
              （可选，可同时添加多只）
            </span>
          </span>
          <Button type="button" variant="outline" size="sm" onClick={addPetCard}>
            <Plus className="h-4 w-4" />
            添加宠物
          </Button>
        </div>
        {petCards.length === 0 ? (
          <p className="border-t border-border/60 px-4 py-3 text-caption text-muted-foreground">
            暂不添加宠物，仅创建会员档案；稍后可在会员详情中补充。
          </p>
        ) : (
          <div className="space-y-3 border-t border-border/60 p-4">
            {petCards.map((pet, index) => (
              <div
                key={pet.key}
                data-pet-card
                className="relative rounded-lg border border-border/60 bg-muted/30 p-3"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-label font-medium text-foreground">
                    宠物 {index + 1}
                  </span>
                  <button
                    type="button"
                    title="移除该宠物"
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => removePetCard(pet.key)}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <PetFields idPrefix={`new-pet-${pet.key}`} />
              </div>
            ))}
          </div>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
    </DynamicFormDialog>
  );
}
