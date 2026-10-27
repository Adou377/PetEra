"use client";

import { useEffect, useState, useTransition } from "react";
import { Check, X, Scissors, Home as HomeIcon } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { DateField } from "@/components/ui/date-field";
import { toast } from "sonner";
import {
  createAppointment,
  getAppointmentFormData,
  searchAppointmentMembers,
} from "@/app/(app)/appointments/actions";
import type { AppointmentFormData, AppointmentMember } from "@/app/(app)/appointments/actions";

export function NewAppointmentDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        {open && <AppointmentForm onCreated={onCreated} onOpenChange={onOpenChange} />}
      </DialogContent>
    </Dialog>
  );
}

function AppointmentForm({
  onCreated,
  onOpenChange,
}: {
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  const [kind, setKind] = useState<"SERVICE" | "BOARDING">("SERVICE");
  const [formData, setFormData] = useState<AppointmentFormData | null>(null);

  // 会员选择
  const [memberQuery, setMemberQuery] = useState("");
  const [members, setMembers] = useState<AppointmentMember[]>([]);
  const [selectedMember, setSelectedMember] = useState<AppointmentMember | null>(null);
  const [petId, setPetId] = useState<string>("");

  const [serviceId, setServiceId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [cageId, setCageId] = useState("");
  const [date, setDate] = useState(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    return toLocalInput(d);
  });
  const [durationMin, setDurationMin] = useState("60");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    getAppointmentFormData().then(setFormData).catch(() => setFormData(null));
  }, []);

  // 会员搜索防抖；memberQuery 清空时通过 onChange 置空 results
  useEffect(() => {
    if (!memberQuery.trim()) return;
    const timer = setTimeout(async () => {
      try {
        const r = await searchAppointmentMembers(memberQuery.trim());
        setMembers(r);
      } catch {
        setMembers([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [memberQuery]);

  const onMemberQueryChange = (v: string) => {
    setMemberQuery(v);
    if (!v.trim()) setMembers([]);
  };

  const selectMember = (m: AppointmentMember) => {
    setSelectedMember(m);
    setPetId(m.pets[0]?.id ?? "");
    setMembers([]);
    setMemberQuery("");
  };

  const clearMember = () => {
    setSelectedMember(null);
    setPetId("");
  };

  const handleSubmit = () => {
    const start = new Date(date);
    if (Number.isNaN(start.getTime())) return toast.error("请选择开始时间");
    const dur = parseInt(durationMin);
    if (Number.isNaN(dur) || dur < 15) return toast.error("时长至少 15 分钟");
    const end = new Date(start.getTime() + dur * 60 * 1000);

    if (kind === "SERVICE" && !serviceId) return toast.error("请选择服务项目");
    if (kind === "BOARDING" && !cageId) return toast.error("请选择空闲笼位");

    startTransition(async () => {
      const r = await createAppointment({
        kind,
        memberId: selectedMember?.id ?? null,
        petId: selectedMember ? petId || null : null,
        staffId: staffId || null,
        serviceId: kind === "SERVICE" ? serviceId : null,
        cageId: kind === "BOARDING" ? cageId : null,
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        note: note.trim() || null,
      });
      if (r.ok) {
        toast.success("预约已创建");
        onCreated();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>新建预约</DialogTitle>
        <DialogDescription>选择会员、项目与时间段，默认状态为待确认</DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        {/* 类型 */}
        <div className="grid grid-cols-2 gap-3">
          <TypeCard
            active={kind === "SERVICE"}
            icon={<Scissors className="h-4 w-4" />}
            title="服务预约"
            onClick={() => setKind("SERVICE")}
          />
          <TypeCard
            active={kind === "BOARDING"}
            icon={<HomeIcon className="h-4 w-4" />}
            title="寄养预约"
            onClick={() => setKind("BOARDING")}
          />
        </div>

        {/* 会员 + 宠物 */}
        <div>
          <Label>会员</Label>
          {selectedMember ? (
            <div className="flex items-center justify-between rounded-lg bg-secondary/60 px-3 py-2">
              <div>
                <span className="text-body font-medium">{selectedMember.name}</span>
                <span className="ml-2 text-caption text-muted-foreground">
                  {selectedMember.phone}
                </span>
              </div>
              <Button variant="ghost" size="icon-xs" onClick={clearMember}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : (
            <div className="relative">
              <Input
                placeholder="搜索会员（选填，可散客预约）"
                value={memberQuery}
                onChange={(e) => onMemberQueryChange(e.target.value)}
              />
              {members.length > 0 && (
                <div className="absolute z-30 mt-1 w-full space-y-1 rounded-xl border border-border/60 bg-popover p-1.5 shadow-popover">
                  {members.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => selectMember(m)}
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-secondary"
                    >
                      <div>
                        <div className="text-body">{m.name}</div>
                        <div className="text-caption text-muted-foreground">{m.phone}</div>
                      </div>
                      {m.pets.length > 0 && (
                        <span className="text-caption text-muted-foreground">
                          {m.pets.length} 只宠物
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedMember && selectedMember.pets.length > 0 && (
            <div className="mt-2">
              <Label>宠物</Label>
              <SelectField
                value={petId}
                onValueChange={setPetId}
                placeholder="选择宠物…"
                options={selectedMember.pets.map((p) => ({
                  value: p.id,
                  label: p.name,
                }))}
              />
            </div>
          )}
        </div>

        {/* 服务 / 笼位 */}
        {kind === "SERVICE" ? (
          <div>
            <Label>服务项目</Label>
            <SelectField
              value={serviceId}
              onValueChange={(v) => {
                setServiceId(v);
                const svc = formData?.services.find((s) => s.id === v);
                if (svc?.durationMin) setDurationMin(String(svc.durationMin));
              }}
              placeholder="选择服务…"
              options={(formData?.services ?? []).map((s) => ({
                value: s.id,
                label: `${s.name}（¥${s.standardPrice.toFixed(2)}）`,
              }))}
            />
          </div>
        ) : (
          <div>
            <Label>空闲笼位</Label>
            <SelectField
              value={cageId}
              onValueChange={setCageId}
              placeholder="选择笼位…"
              options={(formData?.freeCages ?? []).map((c) => ({
                value: c.id,
                label: `${c.code}（${c.size === "LARGE" ? "大" : c.size === "MEDIUM" ? "中" : "小"}）`,
              }))}
            />
          </div>
        )}

        {/* 时间（独占一行，避免 datetime-local 在窄列中被截断） */}
        <div>
          <Label>开始时间</Label>
          <DateField
            type="datetime-local"
            value={date}
            onChange={setDate}
            clearable
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>员工</Label>
            <SelectField
              value={staffId}
              onValueChange={setStaffId}
              placeholder="未指定"
              options={(formData?.staff ?? []).map((s) => ({
                value: s.id,
                label: s.name,
              }))}
            />
          </div>
          <div>
            <Label>时长（分钟）</Label>
            <Input
              type="number"
              min={15}
              step={5}
              value={durationMin}
              onChange={(e) => setDurationMin(e.target.value)}
              className="tabular"
            />
          </div>
        </div>

        <div>
          <Label>备注</Label>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="选填"
            maxLength={200}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            <Check className="h-4 w-4" />
            {pending ? "创建中…" : "创建预约"}
          </Button>
        </div>
      </div>
    </>
  );
}

function TypeCard({
  active,
  icon,
  title,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        active
          ? "flex items-center gap-2 rounded-xl border border-primary bg-primary-soft px-3 py-2.5 text-left transition-colors"
          : "flex items-center gap-2 rounded-xl border border-border/60 bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40"
      }
    >
      {icon}
      <span className="text-body font-semibold">{title}</span>
    </button>
  );
}

// datetime-local 输入值格式化（本地时区）
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
