"use client";

import { useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  createService,
  updateService,
} from "@/app/(app)/services/actions";
import type { ServiceView } from "@/app/(app)/services/actions";

export function ServiceDialog({
  open,
  service,
  categories,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  service: ServiceView | null;
  categories: { id: string; name: string }[];
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        {open && (
          <ServiceForm
            key={service?.id ?? "new"}
            service={service}
            categories={categories}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ServiceForm({
  service,
  categories,
  onOpenChange,
  onSaved,
}: {
  service: ServiceView | null;
  categories: { id: string; name: string }[];
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const [categoryId, setCategoryId] = useState(service?.categoryId ?? categories[0]?.id ?? "");
  const [name, setName] = useState(service?.name ?? "");
  const [price, setPrice] = useState(service ? String(service.standardPrice) : "");
  const [duration, setDuration] = useState(service?.durationMin ? String(service.durationMin) : "");
  const [commType, setCommType] = useState<"FIXED" | "PERCENT">(service?.commissionType ?? "PERCENT");
  const [commValue, setCommValue] = useState(
    service
      ? String(service.commissionType === "FIXED" ? service.commissionFixed : service.commissionRate)
      : ""
  );
  const [pending, startTransition] = useTransition();

  const handleSubmit = () => {
    if (!categoryId) return toast.error("请选择分类");
    if (!name.trim()) return toast.error("请输入服务名称");
    const priceNum = parseFloat(price);
    if (Number.isNaN(priceNum) || priceNum <= 0) return toast.error("请输入正确的标准价格");
    const durNum = duration.trim() === "" ? null : parseInt(duration);
    if (durNum !== null && (Number.isNaN(durNum) || durNum < 0)) return toast.error("建议时长不正确");
    const commNum = parseFloat(commValue);
    if (Number.isNaN(commNum) || commNum <= 0) return toast.error("请输入提成数值");
    if (commType === "PERCENT" && commNum > 100) return toast.error("提成百分比不能超过 100");

    const payload = {
      categoryId,
      name: name.trim(),
      standardPrice: priceNum,
      durationMin: durNum,
      commissionType: commType,
      commissionRate: commType === "PERCENT" ? commNum : null,
      commissionFixed: commType === "FIXED" ? commNum : null,
    };

    startTransition(async () => {
      const r = service
        ? await updateService({ id: service.id, ...payload })
        : await createService(payload);
      if (r.ok) {
        toast.success(service ? "服务已更新" : "服务已创建");
        onSaved();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{service ? "编辑服务" : "新建服务"}</DialogTitle>
        <DialogDescription>
          {service ? "修改名称、价格或提成设置" : "创建后默认上架，收银台立即可选"}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>分类</Label>
            <SelectField
              value={categoryId}
              onValueChange={setCategoryId}
              options={categories.map((c) => ({ value: c.id, label: c.name }))}
            />
          </div>
          <div>
            <Label>建议时长（分钟）</Label>
            <Input
              type="number"
              min={0}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="选填"
              className="tabular"
            />
          </div>
        </div>

        <div>
          <Label>服务名称</Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如：基础洗浴小型犬"
          />
        </div>

        <div>
          <Label>标准价格（元）</Label>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            step={0.01}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="0.00"
            className="tabular"
          />
        </div>

        <div>
          <Label>员工提成</Label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCommType("PERCENT")}
              className={cn(
                "flex-1 rounded-lg border px-3 py-2 text-body",
                commType === "PERCENT"
                  ? "border-primary bg-primary-soft font-medium text-primary"
                  : "border-border/60 bg-card hover:border-primary/40"
              )}
            >
              按百分比
            </button>
            <button
              type="button"
              onClick={() => setCommType("FIXED")}
              className={cn(
                "flex-1 rounded-lg border px-3 py-2 text-body",
                commType === "FIXED"
                  ? "border-primary bg-primary-soft font-medium text-primary"
                  : "border-border/60 bg-card hover:border-primary/40"
              )}
            >
              固定金额
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            {commType === "PERCENT" ? (
              <>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  value={commValue}
                  onChange={(e) => setCommValue(e.target.value)}
                  placeholder="如：30"
                  className="tabular min-w-0 flex-1"
                />
                <span className="shrink-0 whitespace-nowrap text-caption text-muted-foreground">
                  % 按实收比例
                </span>
              </>
            ) : (
              <>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.01}
                  value={commValue}
                  onChange={(e) => setCommValue(e.target.value)}
                  placeholder="如：5"
                  className="tabular min-w-0 flex-1"
                />
                <span className="shrink-0 whitespace-nowrap text-caption text-muted-foreground">
                  元 / 单
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            <Check className="h-4 w-4" />
            {pending ? "保存中…" : service ? "保存" : "创建服务"}
          </Button>
        </div>
      </div>
    </>
  );
}
