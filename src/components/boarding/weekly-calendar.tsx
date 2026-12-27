"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { listWeeklyBoardings } from "@/app/(app)/boarding/actions";

type Span = {
  boardingId: string;
  memberName: string;
  petName: string;
  startAt: string;
  endAt: string;
  status: "CHECKED_IN" | "CHECKED_OUT";
};

/** 周占用页顶部工具条：日期展示 + 上/下/本周导航，放在 Tabs 同一行 */
export function WeekPicker({
  weekStart,
  onWeekStartChange,
}: {
  weekStart: Date;
  onWeekStartChange: (date: Date) => void;
}) {
  const shiftWeek = (days: number) => {
    const next = new Date(weekStart);
    next.setDate(next.getDate() + days);
    onWeekStartChange(next);
  };

  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);

  return (
    <div className="flex items-center gap-2">
      <span className="text-label text-muted-foreground">
        {weekStart.getMonth() + 1}月{weekStart.getDate()}日 – {weekEnd.getMonth() + 1}月{weekEnd.getDate()}日
      </span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="md" iconOnly onClick={() => shiftWeek(-7)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="md" onClick={() => onWeekStartChange(startOfWeek(new Date()))} className="min-w-20">
          <CalendarDays className="h-4 w-4" />
          本周
        </Button>
        <Button variant="outline" size="md" iconOnly onClick={() => shiftWeek(7)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export function WeeklyCalendar({ weekStart }: { weekStart: Date }) {
  const [rows, setRows] = useState<{ cage: { id: string; code: string; size: "LARGE" | "MEDIUM" | "SMALL" }; spans: Span[] }[] | null>(null);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const end = new Date(weekStart);
      end.setDate(end.getDate() + 7);
      setRows(await listWeeklyBoardings(weekStart, end));
    });
  }, [weekStart]);

  useEffect(() => {
    load();
  }, [load]);

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
  const weekdayLabel = (d: Date) => ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const isToday = (d: Date) => d.getTime() === today.getTime();

  if (rows === null) {
    return <div className="text-caption text-muted-foreground">加载中…</div>;
  }

  return (
    <>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-16">
          <div className="text-4xl">🐾</div>
          <p className="mt-3 text-body text-muted-foreground">还没有笼位，去笼位看板添加吧</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border/60 bg-card shadow-card">
          <table className="w-full min-w-[720px] text-left">
            <thead>
              <tr className="border-b border-border/60">
                <th className="sticky left-0 z-10 bg-card px-4 py-2.5 text-label font-medium text-muted-foreground">笼位</th>
                {days.map((d) => (
                  <th key={d.toISOString()} className={cn("px-2 py-2.5 text-center text-caption font-medium", isToday(d) ? "text-primary-ink" : "text-muted-foreground")}>
                    <div>周{weekdayLabel(d)}</div>
                    <div className={cn("tabular", isToday(d) ? "font-semibold" : "")}>{d.getMonth() + 1}/{d.getDate()}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.cage.id} className="border-b border-border/40 last:border-0">
                  <td className="sticky left-0 z-10 whitespace-nowrap border-r border-border/40 bg-card px-4 py-2 text-body font-medium">
                    {row.cage.code}
                  </td>
                  {days.map((d) => {
                    const span = row.spans.find((s) => dayInSpan(d, new Date(s.startAt), new Date(s.endAt)));
                    return (
                      <td key={d.toISOString()} className={cn("px-2 py-1.5", isToday(d) && "bg-primary-soft/40")}>
                        {span ? (
                          <div
                            className={cn(
                              "rounded-lg px-2 py-1.5 text-caption leading-tight",
                              span.status === "CHECKED_IN" ? "bg-info/15 text-info" : "bg-secondary text-muted-foreground"
                            )}
                          >
                            <div className="truncate font-medium">{span.petName}</div>
                            <div className="truncate opacity-80">{span.memberName}</div>
                          </div>
                        ) : (
                          <div className="h-[42px] rounded-lg border border-dashed border-border/50" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function dayInSpan(d: Date, start: Date, end: Date): boolean {
  const day = new Date(d);
  day.setHours(12, 0, 0, 0); // 当天正午判归属
  return day >= start && day <= end;
}

export function startOfWeek(d: Date): Date {
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  const result = new Date(d);
  result.setDate(d.getDate() + diff);
  result.setHours(0, 0, 0, 0);
  return result;
}
