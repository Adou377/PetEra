"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarX2,
  Check,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  createStaff,
  listStaff,
  reinstateStaff,
  toggleStaffActive,
  updateStaff,
} from "@/app/(app)/settings/actions";
import type { StaffView } from "@/lib/contract/settings";
import { SettingsCard, SettingsSection } from "@/components/settings/settings-form";
import { StaffResignDialog } from "@/components/settings/sections/staff-resign-dialog";
import { staffStatus, staffStatusLabel } from "@/lib/staff";
import { cn } from "@/lib/utils";

export function StaffSection() {
  return (
    <SettingsSection>
      <StaffRoster />
    </SettingsSection>
  );
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return iso.slice(0, 10);
}

function StaffRoster() {
  const [staff, setStaff] = useState<StaffView[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [editing, setEditing] = useState<StaffView | "new" | null>(null);
  const [disableTarget, setDisableTarget] = useState<StaffView | null>(null);
  const [resignTarget, setResignTarget] = useState<StaffView | null>(null);
  const [reinstateTarget, setReinstateTarget] = useState<StaffView | null>(null);
  const [togglePending, setTogglePending] = useState(false);
  const [reinstatePending, setReinstatePending] = useState(false);

  const reload = useCallback(() => {
    setListError(null);
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    listStaff()
      .then((rows) => {
        if (!cancelled) setStaff(rows);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setStaff([]);
        setListError(reason instanceof Error && reason.message ? reason.message : "员工名册加载失败");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const setActive = async (target: StaffView, active: boolean) => {
    setTogglePending(true);
    try {
      const result = await toggleStaffActive(target.id, active);
      if (!result.ok) throw new Error(result.error);
      toast.success(active ? `已启用「${target.name}」` : `已停用「${target.name}」`);
      setDisableTarget(null);
      reload();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "更新员工状态失败");
    } finally {
      setTogglePending(false);
    }
  };

  const reinstate = async (target: StaffView) => {
    setReinstatePending(true);
    try {
      const result = await reinstateStaff({ id: target.id });
      if (!result.ok) throw new Error(result.error);
      toast.success(`已恢复「${target.name}」在职`);
      setReinstateTarget(null);
      reload();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "撤销离职失败");
    } finally {
      setReinstatePending(false);
    }
  };

  return (
    <>
      <SettingsCard
        title="员工名册"
        description="员工不创建登录账号，只停用或离职、不删除"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <span className="text-caption text-muted-foreground">
            {staff === null ? "正在加载员工…" : `共 ${staff.length} 位员工`}
          </span>
          <Button size="md" onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" />
            新增员工
          </Button>
        </div>

        {listError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-4">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <div className="text-body font-medium">员工名册加载失败</div>
                <p className="text-caption leading-relaxed text-muted-foreground">{listError}</p>
              </div>
            </div>
            <Button variant="outline" size="md" className="mt-3" onClick={reload}>
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
            <table className="w-full text-body">
              <thead className="text-caption text-muted-foreground">
                <tr className="border-b border-border/60">
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">姓名</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">岗位</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">电话</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">入职日期</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">底薪</th>
                  <th className="whitespace-nowrap px-4 py-3 text-center font-medium">状态</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {staff === null ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-caption text-muted-foreground">
                      正在加载员工…
                    </td>
                  </tr>
                ) : staff.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-caption text-muted-foreground">
                      还没有员工，点击「新增员工」建立员工名册。
                    </td>
                  </tr>
                ) : (
                  staff.map((member) => {
                    const status = staffStatus(member);
                    return (
                    <tr key={member.id} className="border-b border-border/40 last:border-0">
                      <td className="px-4 py-3 text-center">
                        <div className="whitespace-nowrap font-medium">{member.name}</div>
                        {member.note ? (
                          <div className="whitespace-nowrap text-caption text-muted-foreground">
                            {member.note}
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center text-muted-foreground">
                        {member.position || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center text-caption text-muted-foreground">
                        {member.phone || "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center text-caption text-muted-foreground">
                        {formatDate(member.hireDate)}
                      </td>
                      <td className="whitespace-nowrap tabular px-4 py-3 text-center">
                        ¥{member.baseSalary.toFixed(2)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 text-caption",
                            status === "ACTIVE" ? "text-success" : "text-muted-foreground"
                          )}
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              status === "ACTIVE" ? "bg-success" : "bg-muted-foreground"
                            )}
                          />
                          {staffStatusLabel(status)}
                          {status === "RESIGNED" && member.leaveDate ? (
                            <span className="tabular text-muted-foreground">
                              · {member.leaveDate}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button variant="text" size="md" onClick={() => setEditing(member)}>
                            <Pencil className="h-3.5 w-3.5" />
                            编辑
                          </Button>
                          {status === "RESIGNED" ? (
                            <Button
                              variant="text"
                              size="md"
                              onClick={() => setReinstateTarget(member)}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              恢复在职
                            </Button>
                          ) : (
                            <>
                              <Button
                                variant="text"
                                size="md"
                                onClick={() => {
                                  if (member.active) setDisableTarget(member);
                                  else void setActive(member, true);
                                }}
                              >
                                <Power className="h-3.5 w-3.5" />
                                {member.active ? "停用" : "启用"}
                              </Button>
                              <Button
                                variant="text"
                                danger
                                size="md"
                                onClick={() => setResignTarget(member)}
                              >
                                <CalendarX2 className="h-3.5 w-3.5" />
                                办理离职
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </SettingsCard>

      {editing ? (
        <StaffFormDialog
          key={editing === "new" ? "new" : editing.id}
          staff={editing === "new" ? null : editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={disableTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDisableTarget(null);
        }}
        title={disableTarget ? `停用「${disableTarget.name}」？` : "停用员工？"}
        description="停用后该员工不再出现在开单 / 预约 / 寄养的员工选择中，历史订单与提成统计不受影响。"
        confirmLabel="停用员工"
        tone="destructive"
        pending={togglePending}
        onConfirm={() => {
          if (disableTarget) void setActive(disableTarget, false);
        }}
      />

      {resignTarget ? (
        <StaffResignDialog
          key={resignTarget.id}
          staff={resignTarget}
          open
          onOpenChange={(open) => {
            if (!open) setResignTarget(null);
          }}
          onDone={() => {
            setResignTarget(null);
            reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={reinstateTarget !== null}
        onOpenChange={(open) => {
          if (!open) setReinstateTarget(null);
        }}
        title={reinstateTarget ? `恢复「${reinstateTarget.name}」在职？` : "恢复在职？"}
        description="恢复后该员工重新出现在开单 / 预约 / 寄养的员工选择中，离职日期与原因将被清空。"
        confirmLabel="恢复在职"
        pending={reinstatePending}
        onConfirm={() => {
          if (reinstateTarget) void reinstate(reinstateTarget);
        }}
      />
    </>
  );
}

function StaffFormDialog({
  staff,
  open,
  onOpenChange,
  onSaved,
}: {
  staff: StaffView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(staff?.name ?? "");
  const [position, setPosition] = useState(staff?.position ?? "");
  const [phone, setPhone] = useState(staff?.phone ?? "");
  const [hireDate, setHireDate] = useState(staff?.hireDate ? staff.hireDate.slice(0, 10) : "");
  const [baseSalary, setBaseSalary] = useState(
    staff ? String(Number(staff.baseSalary.toFixed(2))) : "0"
  );
  const [note, setNote] = useState(staff?.note ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const salary = Number(baseSalary);
    if (!Number.isFinite(salary) || salary < 0) {
      setError("底薪需为不小于 0 的数字");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const payload = {
        name: name.trim(),
        position: position.trim() || null,
        phone: phone.trim() || null,
        hireDate: hireDate || null,
        baseSalary: Math.round(salary * 100) / 100,
        note: note.trim() || null,
      };
      const result = staff
        ? await updateStaff({ id: staff.id, ...payload })
        : await createStaff(payload);
      if (!result.ok) throw new Error(result.error);
      toast.success(staff ? "员工信息已保存" : "员工已加入名册");
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存员工失败");
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="formWide">
        <DialogHeader>
          <DialogTitle hint="员工不创建登录账号">
            {staff ? "编辑员工" : "新增员工"}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="staff-name">姓名</Label>
            <Input
              id="staff-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="员工姓名"
            />
          </div>
          <div>
            <Label htmlFor="staff-position">岗位（选填）</Label>
            <Input
              id="staff-position"
              value={position}
              onChange={(event) => setPosition(event.target.value)}
              placeholder="如美容师、洗护助理"
            />
          </div>
          <div>
            <Label htmlFor="staff-phone">电话（选填）</Label>
            <Input
              id="staff-phone"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="选填"
            />
          </div>
          <div>
            <Label htmlFor="staff-hire-date">入职日期（选填）</Label>
            <DatePicker
              id="staff-hire-date"
              value={hireDate}
              onChange={setHireDate}
              clearable
            />
          </div>
          <div>
            <Label htmlFor="staff-salary">月底薪（元）</Label>
            <Input
              id="staff-salary"
              type="number"
              inputMode="decimal"
              min={0}
              value={baseSalary}
              onChange={(event) => setBaseSalary(event.target.value)}
              className="tabular"
            />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="staff-note">备注（选填）</Label>
            <Textarea
              id="staff-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="如擅长项目、排班备注等"
              rows={2}
            />
          </div>
          {error ? (
            <p className="text-caption text-destructive sm:col-span-2" aria-live="polite">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-1 sm:col-span-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={pending}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button onClick={submit} disabled={pending || !name.trim()}>
              <Check className="h-4 w-4" />
              {pending ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
