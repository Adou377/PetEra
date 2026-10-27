"use client";

import { useEffect, useState, useTransition } from "react";
import { X, CalendarClock } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/ui/select-field";
import { DateField } from "@/components/ui/date-field";
import { toast } from "sonner";
import {
  checkInBoarding,
  getCheckInFormData,
  searchBoardingMembers,
} from "@/app/(app)/boarding/actions";
import type { CheckInPresetAppointment, BoardingMember } from "@/app/(app)/boarding/actions";

const SIZE_LABEL: Record<string, string> = { LARGE: "大", MEDIUM: "中", SMALL: "小" };

export function CheckInDialog({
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
        {open && <CheckInForm onCreated={onCreated} onOpenChange={onOpenChange} />}
      </DialogContent>
    </Dialog>
  );
}

function CheckInForm({
  onCreated,
  onOpenChange,
}: {
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  // 表单数据：空闲笼位 / 员工 / 签到预约 / 默认押金
  const [formData, setFormData] = useState<{
    cages: { id: string; code: string; size: "LARGE" | "MEDIUM" | "SMALL" }[];
    staff: { id: string; name: string }[];
    boardingAppointments: CheckInPresetAppointment[];
    defaultDepositCents: number;
  } | null>(null);

  // 关联预约（选填：从已签到寄养预约一键带出）
  const [presetId, setPresetId] = useState("");
  // 会员搜索
  const [memberQuery, setMemberQuery] = useState("");
  const [members, setMembers] = useState<BoardingMember[]>([]);
  const [selectedMember, setSelectedMember] = useState<BoardingMember | null>(null);
  const [petId, setPetId] = useState("");

  const [cageId, setCageId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [dailyRate, setDailyRate] = useState("80");
  const [deposit, setDeposit] = useState("");
  const [depositLoaded, setDepositLoaded] = useState(false);
  const [expectedCheckOutAt, setExpectedCheckOutAt] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    d.setHours(18, 0, 0, 0);
    return toLocalInput(d);
  });
  const [checkInAt, setCheckInAt] = useState(() => toLocalInput(new Date()));
  const [feedingNotes, setFeedingNotes] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    getCheckInFormData().then((d) => {
      setFormData(d);
      if (!depositLoaded) {
        setDeposit((d.defaultDepositCents / 100).toFixed(2));
        setDepositLoaded(true);
      }
    }).catch(() => setFormData(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 会员搜索防抖
  useEffect(() => {
    if (!memberQuery.trim()) return;
    const timer = setTimeout(async () => {
      try {
        setMembers(await searchBoardingMembers(memberQuery.trim()));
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

  const selectMember = (m: BoardingMember) => {
    setSelectedMember(m);
    setPetId(m.pets[0]?.id ?? "");
    setMembers([]);
    setMemberQuery("");
  };

  const clearMember = () => {
    setSelectedMember(null);
    setPetId("");
  };

  // 选择已签到寄养预约 → 带出会员/宠物/笼位
  const selectPreset = (id: string) => {
    setPresetId(id);
    const appt = formData?.boardingAppointments.find((a) => a.id === id);
    if (!appt) return;
    if (appt.memberId) {
      setSelectedMember({ id: appt.memberId, name: appt.memberName, phone: "", pets: [] });
      if (appt.petId) setPetId(appt.petId);
      // 无宠物数据时允许手动搜索补充，这里仅保留 id 供提交
    }
    if (appt.cageId) setCageId(appt.cageId);
    if (appt.startAt) setCheckInAt(toLocalInput(new Date(appt.startAt)));
    if (appt.note) setFeedingNotes(appt.note);
  };

  const handleSubmit = () => {
    const selectedPetId = petId || selectedMember?.pets[0]?.id || "";
    if (!selectedMember) return toast.error("请选择会员");
    if (!selectedPetId) return toast.error("请选择宠物");
    if (!cageId) return toast.error("请选择笼位");
    const rateCents = Math.round(parseFloat(dailyRate || "0") * 100);
    if (Number.isNaN(rateCents) || rateCents <= 0) return toast.error("请输入正确的每日费用");
    const depositCents = Math.round(parseFloat(deposit || "0") * 100);
    const start = new Date(checkInAt);
    const end = new Date(expectedCheckOutAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return toast.error("请选择时间");
    if (end <= start) return toast.error("预计离店时间必须晚于入住时间");

    startTransition(async () => {
      const r = await checkInBoarding({
        memberId: selectedMember.id,
        petId: selectedPetId,
        cageId,
        appointmentId: presetId || null,
        checkInAt: start.toISOString(),
        expectedCheckOutAt: end.toISOString(),
        dailyRateCents: rateCents,
        depositCents: Number.isNaN(depositCents) ? 0 : depositCents,
        feedingNotes: feedingNotes.trim() || null,
        emergencyContact: emergencyContact.trim() || null,
      });
      if (r.ok) {
        toast.success("已入住，笼位置为占用");
        onCreated();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>入住登记</DialogTitle>
        <DialogDescription>选择会员与宠物、分配笼位，登记后笼位变为占用</DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        {/* 关联预约：从已签到寄养预约带出 */}
        {(formData?.boardingAppointments.length ?? 0) > 0 && (
          <div>
            <Label>关联预约（选填）</Label>
            <SelectField
              value={presetId}
              onValueChange={selectPreset}
              placeholder="不关联预约"
              options={(formData?.boardingAppointments ?? []).map((a) => ({
                value: a.id,
                label: `${a.memberName} · ${a.petName ?? "宠物"} · ${a.cageCode ?? "未选笼"} · 已签到`,
              }))}
            />
          </div>
        )}

        {/* 会员 */}
        <div>
          <Label>会员</Label>
          {selectedMember ? (
            <div className="flex items-center justify-between rounded-lg bg-secondary/60 px-3 py-2">
              <div>
                <span className="text-body font-medium">{selectedMember.name}</span>
                {selectedMember.phone && (
                  <span className="ml-2 text-caption text-muted-foreground">{selectedMember.phone}</span>
                )}
              </div>
              <Button variant="ghost" size="icon-xs" onClick={clearMember}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : (
            <div className="relative">
              <Input
                placeholder="搜索会员"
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
                        <span className="text-caption text-muted-foreground">{m.pets.length} 只宠物</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 宠物选择 */}
          {selectedMember && (
            <div className="mt-2">
              <Label>宠物</Label>
              {selectedMember.pets.length > 0 ? (
                <SelectField
                  value={petId}
                  onValueChange={setPetId}
                  options={selectedMember.pets.map((p) => ({
                    value: p.id,
                    label: p.breed ? `${p.name}（${p.breed}）` : p.name,
                  }))}
                />
              ) : (
                <div className="text-caption text-muted-foreground">该会员暂无宠物</div>
              )}
            </div>
          )}
        </div>

        {/* 笼位 + 员工 */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>笼位</Label>
            <SelectField
              value={cageId}
              onValueChange={setCageId}
              placeholder="选择空闲笼位…"
              options={(formData?.cages ?? []).map((c) => ({
                value: c.id,
                label: `${c.code}（${SIZE_LABEL[c.size]}）`,
              }))}
            />
          </div>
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
        </div>

        {/* 时间（独占一行，避免 datetime-local 在窄列中被截断） */}
        <div>
          <Label>入住时间</Label>
          <DateField
            type="datetime-local"
            value={checkInAt}
            onChange={setCheckInAt}
            clearable
          />
        </div>
        <div>
          <Label>预计离店</Label>
          <DateField
            type="datetime-local"
            value={expectedCheckOutAt}
            onChange={setExpectedCheckOutAt}
            clearable
          />
        </div>

        {/* 费用 */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>每日费用（元）</Label>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step={1}
              value={dailyRate}
              onChange={(e) => setDailyRate(e.target.value)}
              className="tabular"
            />
          </div>
          <div>
            <Label>押金（元）</Label>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step={1}
              value={deposit}
              onChange={(e) => setDeposit(e.target.value)}
              className="tabular"
            />
          </div>
        </div>

        {/* 叮嘱 + 紧急联系人 */}
        <div className="space-y-2">
          <div>
            <Label>喂食 / 用药叮嘱</Label>
            <Textarea
              value={feedingNotes}
              onChange={(e) => setFeedingNotes(e.target.value)}
              placeholder="选填，如：每日两餐，需加水"
              maxLength={300}
            />
          </div>
          <div>
            <Label>紧急联系人</Label>
            <Input
              value={emergencyContact}
              onChange={(e) => setEmergencyContact(e.target.value)}
              placeholder="选填，姓名 + 电话"
              maxLength={100}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            <CalendarClock className="h-4 w-4" />
            {pending ? "登记中…" : "确认入住"}
          </Button>
        </div>
      </div>
    </>
  );
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
