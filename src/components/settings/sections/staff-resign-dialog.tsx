"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CalendarX2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SelectField } from "@/components/ui/select-field";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getStaffResignPreview,
  resignStaff,
} from "@/app/(app)/settings/actions";
import type { StaffResignPreview, StaffView } from "@/lib/contract/settings";
import { formatIsoDate, formatTenure, todayStart } from "@/lib/staff";

/** 离职原因预设（与后端校验兼容，后端只限长度不枚举报错） */
const LEAVE_REASON_OPTIONS = [
  { label: "主动离职", value: "主动离职" },
  { label: "合同到期", value: "合同到期" },
  { label: "试用期未通过", value: "试用期未通过" },
  { label: "解雇", value: "解雇" },
  { label: "其他", value: "其他" },
];

/**
 * 办理离职弹窗。
 *
 * 口径：
 * - 离职是不可逆的业务终态（可显式撤销），与「停用」区分：停用是临时禁用，离职带日期与原因。
 * - 离职后该员工不再出现在开单 / 预约 / 寄养的员工选择中，历史订单与提成明细保留。
 * - 离职月的提成由主进程自动生成草稿结算单，老板到「员工提成」页确认发放。
 */
export function StaffResignDialog({
  staff,
  open,
  onOpenChange,
  onDone,
}: {
  staff: StaffView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [leaveDate, setLeaveDate] = useState(() => formatIsoDate(todayStart()));
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveNote, setLeaveNote] = useState("");
  const [preview, setPreview] = useState<StaffResignPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // 预检结果只在异步回调里落地（不在 effect 体内同步 setState，避免级联渲染）
    getStaffResignPreview({ id: staff.id })
      .then((value) => {
        if (!cancelled) setPreview(value);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setPreviewError(
          reason instanceof Error && reason.message ? reason.message : "预检失败"
        );
      });
    return () => {
      cancelled = true;
    };
  }, [open, staff.id]);

  const tenure = formatTenure(staff.hireDate, leaveDate || null);
  const leaveDateInvalid =
    !!leaveDate &&
    (leaveDate > formatIsoDate(todayStart()) ||
      (!!staff.hireDate && leaveDate < staff.hireDate));

  const submit = async () => {
    if (!leaveDate) {
      setError("请选择离职日期");
      return;
    }
    if (leaveDateInvalid) {
      setError(
        leaveDate > formatIsoDate(todayStart())
          ? "离职日期不能晚于今天"
          : "离职日期不能早于入职日期"
      );
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await resignStaff({
        id: staff.id,
        leaveDate,
        leaveReason: leaveReason || null,
        leaveNote: leaveNote.trim() || null,
      });
      if (!result.ok) throw new Error(result.error);
      toast.success(`已为「${staff.name}」办理离职`);
      if (result.periodId) {
        toast.warning(
          result.periodReused
            ? `${result.period} 提成结算单已存在（¥${result.periodCommission.toFixed(2)}），请到「员工提成」页确认发放`
            : `已生成 ${result.period} 提成结算单（¥${result.periodCommission.toFixed(2)}），请到「员工提成」页确认发放`
        );
      } else if (result.unpaidPeriods > 0) {
        toast.warning(
          `还有 ${result.unpaidPeriods} 张提成结算单未发放，请到「员工提成」页处理`
        );
      }
      onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "办理离职失败");
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle hint="离职后不再参与开单指派与提成统计，历史数据保留">
            办理离职
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-border/60 bg-secondary/30 px-4 py-3 text-body">
            <dt className="text-caption text-muted-foreground">姓名</dt>
            <dd className="text-right font-medium">{staff.name}</dd>
            <dt className="text-caption text-muted-foreground">岗位</dt>
            <dd className="text-right text-muted-foreground">
              {staff.position || "—"}
            </dd>
            <dt className="text-caption text-muted-foreground">入职日期</dt>
            <dd className="text-right tabular text-muted-foreground">
              {staff.hireDate || "—"}
            </dd>
            <dt className="text-caption text-muted-foreground">在职时长</dt>
            <dd className="text-right tabular text-muted-foreground">
              {tenure ? `${tenure}（至 ${leaveDate}）` : "未填写入职日期"}
            </dd>
          </dl>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="staff-leave-date">离职日期</Label>
              <DatePicker
                id="staff-leave-date"
                value={leaveDate}
                onChange={setLeaveDate}
              />
              {leaveDateInvalid ? (
                <p className="mt-1 text-caption text-destructive" aria-live="polite">
                  {leaveDate > formatIsoDate(todayStart())
                    ? "离职日期不能晚于今天"
                    : "离职日期不能早于入职日期"}
                </p>
              ) : null}
            </div>
            <div>
              <Label>离职原因</Label>
              <SelectField
                value={leaveReason}
                onValueChange={setLeaveReason}
                options={LEAVE_REASON_OPTIONS}
                placeholder="选择原因（选填）"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="staff-leave-note">交接说明（选填）</Label>
            <Textarea
              id="staff-leave-note"
              value={leaveNote}
              onChange={(event) => setLeaveNote(event.target.value)}
              placeholder="如客户交接、笼位与在店物品交接情况"
              rows={2}
            />
          </div>

          {previewError ? (
            <p className="text-caption text-muted-foreground" aria-live="polite">
              预检未完成（{previewError}），不影响办理离职。
            </p>
          ) : null}

          {preview && (preview.unpaidPeriods > 0 || preview.activeBoardings > 0 || preview.openAppointments > 0) ? (
            <div
              className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3"
              role="alert"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                <ul className="min-w-0 space-y-1.5 text-caption leading-relaxed text-muted-foreground">
                  {preview.unpaidPeriods > 0 ? (
                    <li className="flex flex-wrap items-baseline gap-x-2">
                      <span>
                        该员工有 {preview.unpaidPeriods} 张未发放的提成结算单，合计{" "}
                        <span className="tabular">¥{preview.unpaidCommission.toFixed(2)}</span>
                        ，离职后仍可发放，建议先结清。
                      </span>
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto shrink-0 gap-1 px-0 font-medium"
                        render={<Link href="/commission" />}
                      >
                        去员工提成
                        <ArrowRight className="h-3 w-3" />
                      </Button>
                    </li>
                  ) : null}
                  {preview.activeBoardings > 0 ? (
                    <li className="flex flex-wrap items-baseline gap-x-2">
                      <span>
                        名下有 {preview.activeBoardings} 个在住寄养单，离职后无法再指派，请提前安排交接。
                      </span>
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto shrink-0 gap-1 px-0 font-medium"
                        render={<Link href="/boarding" />}
                      >
                        去寄养管理
                        <ArrowRight className="h-3 w-3" />
                      </Button>
                    </li>
                  ) : null}
                  {preview.openAppointments > 0 ? (
                    <li className="flex flex-wrap items-baseline gap-x-2">
                      <span>
                        名下有 {preview.openAppointments} 个未完成预约，离职后无法再指派，请提前改派。
                      </span>
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto shrink-0 gap-1 px-0 font-medium"
                        render={<Link href="/appointments" />}
                      >
                        去预约管理
                        <ArrowRight className="h-3 w-3" />
                      </Button>
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="text-caption text-destructive" aria-live="polite">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={pending}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button
            danger
            onClick={submit}
            disabled={pending || !leaveDate || leaveDateInvalid}
            loading={pending}
            loadingLabel="办理中…"
          >
            <CalendarX2 className="h-4 w-4" />
            确认离职
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
