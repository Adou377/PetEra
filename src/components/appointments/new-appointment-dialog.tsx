"use client";

import { useEffect, useState, useTransition } from "react";
import { Scissors, Home as HomeIcon } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import {
  SearchSelect,
  SearchSelectOption,
  SearchSelectValue,
} from "@/components/ui/search-select";
import { DatePicker } from "@/components/ui/date-picker";
import { FormActions } from "@/components/ui/form-actions";
import { toLocalDateTimeInput } from "@/lib/date";
import { MEMBER_LOOKUP_HINT } from "@/lib/contract/member-lookup";
import { toast } from "sonner";
import {
  createAppointment,
  getAppointmentFormData,
  searchAppointmentMembers,
} from "@/app/(app)/appointments/actions";
import type { AppointmentFormData, AppointmentMember } from "@/app/(app)/appointments/actions";
import { Button } from "@/components/ui/button";

export function NewAppointmentDialog({
  open,
  onOpenChange,
  onCreated,
  memberPreset = null,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
  memberPreset?: { memberId: string; memberName: string } | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide">
        {open && (
          <AppointmentForm
            memberPreset={memberPreset}
            onCreated={onCreated}
            onOpenChange={onOpenChange}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AppointmentForm({
  memberPreset,
  onCreated,
  onOpenChange,
}: {
  memberPreset?: { memberId: string; memberName: string } | null;
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  const [kind, setKind] = useState<"SERVICE" | "BOARDING">("SERVICE");
  const [formData, setFormData] = useState<AppointmentFormData | null>(null);

  // 会员选择
  const [selectedMember, setSelectedMember] = useState<AppointmentMember | null>(null);
  const [petId, setPetId] = useState<string>("");

  const [serviceId, setServiceId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [cageId, setCageId] = useState("");
  const [date, setDate] = useState(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    return toLocalDateTimeInput(d);
  });
  const [durationMin, setDurationMin] = useState("60");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    getAppointmentFormData().then(setFormData).catch(() => setFormData(null));
  }, []);

  useEffect(() => {
    if (!memberPreset) return;
    let alive = true;
    searchAppointmentMembers(memberPreset.memberName)
      .then((list) => {
        const m = list.find((x) => x.id === memberPreset.memberId) ?? list[0];
        if (!alive || !m) return;
        setSelectedMember(m);
        setPetId(m.pets[0]?.id ?? "");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [memberPreset]);

  // 选中 / 清空会员时同步重置宠物
  const handleMemberChange = (m: AppointmentMember | null) => {
    setSelectedMember(m);
    setPetId(m?.pets[0]?.id ?? "");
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
        <DialogTitle hint="选择会员、项目与时间段；创建后的预约默认待确认">新建预约</DialogTitle>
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
          <SearchSelect<AppointmentMember>
            value={selectedMember}
            onValueChange={handleMemberChange}
            search={searchAppointmentMembers}
            getKey={(m) => m.id}
            placeholder={`${MEMBER_LOOKUP_HINT}（选填，可散客预约）`}
            selectedClassName="rounded-lg bg-secondary/60 px-3 py-2"
            renderOption={(m) => (
              <SearchSelectOption
                title={m.name}
                description={m.phone}
                meta={m.pets.length > 0 ? `${m.pets.length} 只宠物` : undefined}
              />
            )}
            renderValue={(m) => (
              <SearchSelectValue title={m.name} description={m.phone} />
            )}
          />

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
          <DatePicker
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

        <FormActions
          onCancel={() => onOpenChange(false)}
          onSubmit={handleSubmit}
          pending={pending}
          submitLabel="创建预约"
          pendingLabel="创建中…"
        />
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
    <Button variant="text" size="md" bareContent pressFeedback={false}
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
    </Button>
  );
}

