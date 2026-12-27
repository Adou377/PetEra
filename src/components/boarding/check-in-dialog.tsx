"use client";

import { useEffect, useState, useTransition } from "react";
import { CalendarClock } from "lucide-react";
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
import { centsToYuanInput, formatCents } from "@/lib/format";
import { toast } from "sonner";
import {
  checkInBoarding,
  getCheckInFormData,
  searchBoardingMembers,
} from "@/app/(app)/boarding/actions";
import type {
  CheckInPresetAppointment,
  BoardingMember,
  BoardingCage,
} from "@/app/(app)/boarding/actions";

const SIZE_LABEL: Record<string, string> = { LARGE: "大", MEDIUM: "中", SMALL: "小" };

export function CheckInDialog({
  open,
  onOpenChange,
  onCreated,
  preset = null,
  memberPreset = null,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
  // 从空闲笼位卡片调起时带入，锁定笼位与挂牌日价
  preset?: { cageId?: string; dailyRateCents?: number } | null;
  // 从全局查档面板「寄养入住」带入的会员
  memberPreset?: { memberId: string; memberName: string } | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="wide">
        {open && (
          <CheckInForm
            preset={preset}
            memberPreset={memberPreset}
            onCreated={onCreated}
            onOpenChange={onOpenChange}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CheckInForm({
  preset,
  memberPreset,
  onCreated,
  onOpenChange,
}: {
  preset: { cageId?: string; dailyRateCents?: number } | null;
  memberPreset?: { memberId: string; memberName: string } | null;
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  // 表单数据：空闲笼位 / 员工 / 签到预约 / 默认押金
  const [formData, setFormData] = useState<{
    cages: BoardingCage[];
    staff: { id: string; name: string }[];
    boardingAppointments: CheckInPresetAppointment[];
    defaultDepositCents: number;
  } | null>(null);

  // 关联预约（选填：从已签到寄养预约一键带出）
  const [presetId, setPresetId] = useState("");
  // 会员搜索
  const [selectedMember, setSelectedMember] = useState<BoardingMember | null>(null);
  const [petId, setPetId] = useState("");

  const [cageId, setCageId] = useState(preset?.cageId ?? "");
  const [staffId, setStaffId] = useState("");
  const [dailyRate, setDailyRate] = useState(
    preset?.dailyRateCents ? centsToYuanInput(preset.dailyRateCents) : ""
  );
  const [deposit, setDeposit] = useState("");
  const [depositLoaded, setDepositLoaded] = useState(false);
  const [expectedCheckOutAt, setExpectedCheckOutAt] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    d.setHours(18, 0, 0, 0);
    return toLocalDateTimeInput(d);
  });
  const [checkInAt, setCheckInAt] = useState(() => toLocalDateTimeInput(new Date()));
  const [feedingNotes, setFeedingNotes] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!memberPreset) return;
    let alive = true;
    searchBoardingMembers(memberPreset.memberName)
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

  useEffect(() => {
    getCheckInFormData().then((d) => {
      setFormData(d);
      if (!depositLoaded) {
        setDeposit(formatCents(d.defaultDepositCents));
        setDepositLoaded(true);
      }
    }).catch(() => setFormData(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 选中 / 清空会员时同步重置宠物
  const handleMemberChange = (m: BoardingMember | null) => {
    setSelectedMember(m);
    setPetId(m?.pets[0]?.id ?? "");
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
    if (appt.cageId) {
      setCageId(appt.cageId);
      const matchedCage = formData?.cages.find((c) => c.id === appt.cageId);
      if (matchedCage) setDailyRate(centsToYuanInput(matchedCage.dailyRateCents));
    }
    if (appt.startAt) setCheckInAt(toLocalDateTimeInput(new Date(appt.startAt)));
    if (appt.note) setFeedingNotes(appt.note);
  };

  const handleCageChange = (id: string) => {
    setCageId(id);
    const selectedCage = formData?.cages.find((c) => c.id === id);
    if (selectedCage) setDailyRate(centsToYuanInput(selectedCage.dailyRateCents));
  };

  const selectedCage = formData?.cages.find((c) => c.id === cageId);
  const enteredRateCents = Math.round(Number(dailyRate || "0") * 100);
  const belowListPrice = Boolean(
    selectedCage &&
      Number.isFinite(enteredRateCents) &&
      enteredRateCents > 0 &&
      enteredRateCents < selectedCage.dailyRateCents
  );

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
        staffId: staffId || null,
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
        <DialogTitle hint="选择会员与宠物、分配笼位；登记成功后笼位变为占用">入住登记</DialogTitle>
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
          <SearchSelect<BoardingMember>
            value={selectedMember}
            onValueChange={handleMemberChange}
            search={searchBoardingMembers}
            getKey={(m) => m.id}
            placeholder={MEMBER_LOOKUP_HINT}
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
              onValueChange={handleCageChange}
              placeholder="选择空闲笼位…"
              options={(formData?.cages ?? []).map((c) => ({
                value: c.id,
                label: `${c.code}（${SIZE_LABEL[c.size]} · ¥${centsToYuanInput(c.dailyRateCents)}/天）`,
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
          <DatePicker
            type="datetime-local"
            value={checkInAt}
            onChange={setCheckInAt}
            clearable
          />
        </div>
        <div>
          <Label>预计离店</Label>
          <DatePicker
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
              step="0.01"
              value={dailyRate}
              onChange={(e) => setDailyRate(e.target.value)}
              className="tabular"
            />
            {belowListPrice && selectedCage && (
              <p className="mt-1 text-caption text-warning" role="status">
                低于挂牌价 ¥{centsToYuanInput(selectedCage.dailyRateCents)}/天，请确认是否优惠
              </p>
            )}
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

        <FormActions
          onCancel={() => onOpenChange(false)}
          onSubmit={handleSubmit}
          pending={pending}
          submitIcon={<CalendarClock className="h-4 w-4" />}
          submitLabel="确认入住"
          pendingLabel="登记中…"
        />
      </div>
    </>
  );
}
