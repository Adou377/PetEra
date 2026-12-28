"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Scissors, Home as HomeIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { springDefault } from "@/lib/design/motion";
import { cn } from "@/lib/utils";
import {
  listAppointments,
  checkInAppointment,
  updateAppointmentStatus,
} from "@/app/(app)/appointments/actions";
import type { AppointmentView } from "@/app/(app)/appointments/actions";
import { NewAppointmentDialog } from "./new-appointment-dialog";
import { consumeLookupPreset } from "@/lib/member-lookup-preset";

const STATUS_META: Record<
  AppointmentView["status"],
  { label: string; cls: string; dot: string }
> = {
  PENDING: { label: "待确认", cls: "bg-warning/15 text-warning", dot: "bg-warning" },
  CONFIRMED: { label: "已确认", cls: "bg-info/15 text-info", dot: "bg-info" },
  CHECKED_IN: { label: "已签到", cls: "bg-success/15 text-success", dot: "bg-success" },
  CANCELLED: { label: "已取消", cls: "bg-secondary text-muted-foreground", dot: "bg-muted-foreground" },
  COMPLETED: { label: "已完成", cls: "bg-secondary text-muted-foreground", dot: "bg-muted-foreground" },
};

type ViewMode = "week" | "day";

export function AppointmentsPage() {
  const [mode, setMode] = useState<ViewMode>("week");
  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeek(new Date()));
  const [appointments, setAppointments] = useState<AppointmentView[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newMemberPreset, setNewMemberPreset] = useState<{
    memberId: string;
    memberName: string;
  } | null>(null);
  const [, startTransition] = useTransition();

  // 全局查档面板「新建预约」带入会员（异步回调中执行 setState，避免级联渲染）
  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      const preset = consumeLookupPreset("new_appointment");
      if (!preset) return;
      setNewMemberPreset({ memberId: preset.memberId, memberName: preset.memberName });
      setNewOpen(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(() => {
    startTransition(async () => {
      const rangeStart = new Date(weekStart);
      const rangeEnd = new Date(weekStart);
      rangeEnd.setDate(rangeEnd.getDate() + 7);
      const list = await listAppointments(rangeStart, rangeEnd);
      setAppointments(list);
    });
  }, [weekStart]);

  useEffect(() => {
    load();
  }, [load]);

  const shiftWeek = (days: number) => {
    setWeekStart((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + days);
      return next;
    });
  };

  const handleModeChange = (m: ViewMode) => {
    setMode(m);
    if (m === "week") {
      // 切换到周视图时对齐到周一，避免日视图残留的偏移导致周视图不以周一开头
      setWeekStart((prev) => startOfWeek(prev));
    } else {
      // 切换到日视图时定位到今天
      setWeekStart(today);
    }
  };

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const days = mode === "week"
    ? Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weekStart);
        d.setDate(d.getDate() + i);
        return d;
      })
    : [new Date(weekStart)];

  const weekdayLabel = (d: Date) =>
    ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  const isToday = (d: Date) => d.getTime() === today.getTime();
  const isSameDate = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  // 时段：08:00 - 22:00 每小时一格
  const hours = Array.from({ length: 15 }, (_, i) => 8 + i);

  const apptsByDay = (d: Date) =>
    (appointments ?? []).filter((a) => isSameDate(new Date(a.startAt), d));

  return (
    <div className="space-y-6">
      {/* 周/日切换 + 导航 + 新建 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <ViewToggle mode={mode} setMode={handleModeChange} />
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="md" iconOnly onClick={() => shiftWeek(mode === "week" ? -7 : -1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              onClick={() => setWeekStart(mode === "week" ? startOfWeek(new Date()) : today)}
              className="min-w-24"
            >
              <CalendarDays className="h-4 w-4" />
              {weekStart.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}
              {mode === "week"
                ? isSameDate(weekStart, startOfWeek(today)) ? "（本周）" : ""
                : isSameDate(weekStart, today) ? "（今天）" : ""}
            </Button>
            <Button variant="outline" size="md" iconOnly onClick={() => shiftWeek(mode === "week" ? 7 : 1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          <Button onClick={() => { setNewMemberPreset(null); setNewOpen(true); }}>
            <Plus className="h-4 w-4" />
            新建预约
          </Button>
        </div>
      </div>

      {appointments === null ? (
        <div className="rounded-2xl border border-border/60 bg-card p-10 text-center text-caption text-muted-foreground">
          加载中…
        </div>
      ) : mode === "week" ? (
        <WeekGrid
          days={days}
          hours={hours}
          apptsByDay={apptsByDay}
          isToday={isToday}
          weekdayLabel={weekdayLabel}
          onShift={shiftWeek}
          onReload={load}
        />
      ) : (
        <DayColumns
          day={days[0]}
          hours={hours}
          apptsByDay={apptsByDay}
          isToday={isToday}
          weekdayLabel={weekdayLabel}
          onShift={shiftWeek}
          onReload={load}
        />
      )}

      <NewAppointmentDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        memberPreset={newMemberPreset}
        onCreated={() => {
          setNewOpen(false);
          setNewMemberPreset(null);
          load();
        }}
      />
    </div>
  );
}

function ViewToggle({
  mode,
  setMode,
}: {
  mode: ViewMode;
  setMode: (m: ViewMode) => void;
}) {
  return (
    <Tabs value={mode} onValueChange={(v) => setMode(v as ViewMode)}>
      <TabsList>
        <TabsTrigger value="week">周视图</TabsTrigger>
        <TabsTrigger value="day">日视图</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

// ============ 网格 ============

function WeekGrid({
  days,
  hours,
  apptsByDay,
  isToday,
  weekdayLabel,
  onShift,
  onReload,
}: {
  days: Date[];
  hours: number[];
  apptsByDay: (d: Date) => AppointmentView[];
  isToday: (d: Date) => boolean;
  weekdayLabel: (d: Date) => string;
  onShift: (days: number) => void;
  onReload: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
      <div className="grid grid-cols-7 border-b border-border/60">
        {days.map((d) => (
          <div
            key={d.toISOString()}
            className={cn(
              "flex flex-col items-center gap-0.5 py-3",
              isToday(d) && "bg-primary-soft"
            )}
          >
            <span className="text-caption text-muted-foreground">周{weekdayLabel(d)}</span>
            <span
              className={cn(
                "text-title font-semibold",
                isToday(d) ? "text-primary-ink" : "text-foreground"
              )}
            >
              {d.getMonth() + 1}月{d.getDate()}日
            </span>
          </div>
        ))}
      </div>

      <div className="flex max-h-[560px] overflow-y-auto">
        {/* 时间轴 */}
        <div className="sticky left-0 z-10 w-14 shrink-0 border-r border-border/40 bg-card">
          {hours.map((h) => (
            <div
              key={h}
              className="flex h-20 items-start justify-end pr-2 pt-1 text-caption text-muted-foreground"
            >
              {h}:00
            </div>
          ))}
        </div>

        {/* 7 天时段列 */}
        <div className="grid flex-1 grid-cols-7">
          {days.map((d) => (
            <div key={d.toISOString()} className="border-r border-border/40 last:border-r-0">
              {hours.map((h) => (
                <div key={h} className="relative h-20 border-b border-border/30">
                  {/* 该时段预约 */}
                  {apptsByDay(d)
                    .filter((a) => new Date(a.startAt).getHours() === h)
                    .map((a) => (
                      <AppointmentCard
                        key={a.id}
                        appt={a}
                        onReload={onReload}
                        onShift={onShift}
                      />
                    ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ============ 日视图：上午/下午双栏 ============

function DayColumns({
  day,
  hours,
  apptsByDay,
  isToday,
  weekdayLabel,
  onShift,
  onReload,
}: {
  day: Date;
  hours: number[];
  apptsByDay: (d: Date) => AppointmentView[];
  isToday: (d: Date) => boolean;
  weekdayLabel: (d: Date) => string;
  onShift: (days: number) => void;
  onReload: () => void;
}) {
  // 三栏划分：上午 8-12、下午 13-17、晚上 18-22
  const morning = hours.filter((h) => h <= 12);
  const afternoon = hours.filter((h) => h >= 13 && h <= 17);
  const evening = hours.filter((h) => h >= 18);

  const sections = [
    { title: "上午", cols: morning },
    { title: "下午", cols: afternoon },
    { title: "晚上", cols: evening },
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-card">
      {/* 日期头 */}
      <div className="flex items-center justify-center gap-2 border-b border-border/60 py-3">
        <span
          className={cn(
            "text-title font-semibold",
            isToday(day) ? "text-primary-ink" : "text-foreground"
          )}
        >
          {day.getMonth() + 1}月{day.getDate()}日
        </span>
        <span className="text-caption text-muted-foreground">周{weekdayLabel(day)}</span>
      </div>

      {/* 上午 / 下午 / 晚上 三栏 */}
      <div className="grid max-h-[560px] grid-cols-3 overflow-y-auto">
        {sections.map((sec, idx) => (
          <div
            key={sec.title}
            className={cn(
              "flex flex-col",
              idx < sections.length - 1 ? "border-r border-border/60" : ""
            )}
          >
            <div className="sticky top-0 z-10 flex items-center justify-center border-b border-border/40 bg-card py-1.5">
              <span className="text-label font-medium text-muted-foreground">{sec.title}</span>
            </div>
            <div className="flex flex-1">
              {/* 时间轴 */}
              <div className="w-12 shrink-0 border-r border-border/40">
                {sec.cols.map((h) => (
                  <div
                    key={h}
                    className="flex h-20 items-start justify-end pr-2 pt-1 text-caption text-muted-foreground"
                  >
                    {h}:00
                  </div>
                ))}
              </div>
              {/* 时段列 */}
              <div className="flex-1">
                {sec.cols.map((h) => (
                  <div key={h} className="relative h-20 border-b border-border/30">
                    {apptsByDay(day)
                      .filter((a) => new Date(a.startAt).getHours() === h)
                      .map((a) => (
                        <AppointmentCard
                          key={a.id}
                          appt={a}
                          onReload={onReload}
                          onShift={onShift}
                        />
                      ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AppointmentCard({
  appt,
  onReload,
}: {
  appt: AppointmentView;
  onReload: () => void;
  onShift: (days: number) => void;
}) {
  const [, startTransition] = useTransition();
  const router = useRouter();
  // 寄养预约签到后是「待入住」而非「已签到」—— 真正的入住在寄养管理办
  // （入住登记时在「关联预约」里选中它即可绑定）。
  const awaitingCheckin = appt.kind === "BOARDING" && appt.status === "CHECKED_IN";
  const meta = awaitingCheckin
    ? { label: "待入住", cls: "bg-info/15 text-info", dot: "bg-info" }
    : STATUS_META[appt.status];

  const canCheckIn = appt.status === "PENDING" || appt.status === "CONFIRMED";

  const handleCheckIn = () => {
    startTransition(async () => {
      const r = await checkInAppointment(appt.id);
      if (r.ok) {
        if (r.nextStep === "boarding_checkin") {
          // 寄养签到只是「到店」，还得去寄养管理办入住（选笼位 / 费率 / 押金）
          toast.success("已签到，请到寄养管理办理入住", {
            action: {
              label: "去寄养管理",
              onClick: () => router.push("/boarding"),
            },
          });
        } else {
          toast.success(
            r.orderId ? "已签到，待结算订单已生成" : "已签到"
          );
        }
        onReload();
      } else {
        toast.error(r.error);
      }
    });
  };

  const handleStatus = (status: "CONFIRMED" | "COMPLETED" | "CANCELLED") => {
    startTransition(async () => {
      const r = await updateAppointmentStatus(appt.id, status);
      if (r.ok) {
        toast.success("已更新");
        onReload();
      } else {
        toast.error(r.error);
      }
    });
  };

  const title =
    appt.kind === "SERVICE"
      ? appt.serviceName ?? "服务预约"
      : appt.cageCode
        ? `寄养 · ${appt.cageCode}`
        : "寄养预约";

  return (
    <motion.div
      layout
      transition={springDefault}
      className={cn(
        "absolute inset-x-1 top-1 z-20 rounded-lg border p-1.5 shadow-card",
        appt.kind === "SERVICE"
          ? "border-primary/30 bg-primary-soft"
          : "border-info/30 bg-info/10"
      )}
    >
      <div className="flex items-center gap-1">
        {appt.kind === "SERVICE" ? (
          <Scissors className="h-3 w-3 text-primary-ink" />
        ) : (
          <HomeIcon className="h-3 w-3 text-info" />
        )}
        <span className="truncate text-[11px] font-semibold">{title}</span>
      </div>
      <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
        {appt.memberName ?? "散客"}
        {appt.petName ? ` · ${appt.petName}` : ""}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <Badge className={cn("rounded px-1 py-px text-[9px]", meta.cls)}>
          {meta.label}
        </Badge>
        {canCheckIn && (
          <Button variant="text" size="sm" hoverSurface={false}
            onClick={handleCheckIn}
            className="rounded bg-success px-1 py-px text-[9px] font-medium text-success-foreground hover:bg-[color-mix(in_oklch,var(--success)_86%,black)] hover:text-success-foreground dark:hover:bg-[color-mix(in_oklch,var(--success)_92%,white)] h-auto"
          >
            签到
          </Button>
        )}
        {appt.status === "PENDING" && (
          <Button variant="text" size="sm"
            onClick={() => handleStatus("CONFIRMED")}
            className="rounded bg-secondary px-1 py-px text-[9px] text-muted-foreground hover:text-foreground h-auto"
          >
            确认
          </Button>
        )}
      </div>
      {appt.orderId && (
        <div className="mt-1 truncate text-[9px] text-info">待结算订单已生成</div>
      )}
    </motion.div>
  );
}

// ============ 工具 ============

function startOfWeek(d: Date): Date {
  const day = d.getDay(); // 0=周日
  const diff = day === 0 ? -6 : 1 - day; // 周一作为一周开始
  const result = new Date(d);
  result.setDate(d.getDate() + diff);
  result.setHours(0, 0, 0, 0);
  return result;
}
