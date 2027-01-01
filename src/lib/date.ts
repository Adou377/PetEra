// 通用日期工具（纯函数，无副作用，渲染层与主进程共用）
// 所有日期均按「本地自然日」口径处理，避免 toISOString / toLocaleDateString 的 UTC 偏移与格式差异。

/** 自定义区间最长跨度（自然日） */
export const MAX_CUSTOM_DAYS = 366;

/** 自然日 0 点 */
export function dayStart(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** 本地自然日键 yyyy-MM-dd */
export function dateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 解析 yyyy-MM-dd 为本地自然日 0 点；非法日期返回 null */
export function parseLocalDate(value: string | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const date = new Date(y, mo, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo || date.getDate() !== d) return null;
  return date;
}

/** 解析 yyyy-MM；非法月份返回 null */
export function parseMonthLabel(value: string | undefined): { y: number; m0: number } | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const m0 = Number(m[2]) - 1;
  if (m0 < 0 || m0 > 11) return null;
  return { y, m0 };
}

/** 当前月份 yyyy-MM */
export function currentMonthLabel(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** 自定义区间默认值：本月 1 日至今天 */
export function defaultCustomRange(now: Date = new Date()): { start: string; end: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: dateKey(start), end: dateKey(now) };
}

/** 自定义区间校验：返回错误文案，合法返回 null */
export function customRangeError(start: string, end: string): string | null {
  if (!start || !end) return "请选择完整的开始和结束日期";
  const s = parseLocalDate(start);
  const e = parseLocalDate(end);
  if (!s || !e) return "日期格式不正确";
  if (s.getTime() > e.getTime()) return "开始日期不能晚于结束日期";
  const days = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  if (days > MAX_CUSTOM_DAYS) return `自定义区间最长支持 ${MAX_CUSTOM_DAYS} 天`;
  return null;
}

/** 自然周（周一 0 点起）区间 [start, end) */
export function weekBounds(now: Date): { start: Date; end: Date } {
  const start = dayStart(now);
  const dow = (start.getDay() + 6) % 7; // 周一 = 0
  start.setDate(start.getDate() - dow);
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return { start, end };
}

/** 自然月区间 [start, end) */
export function monthBounds(now: Date): { start: Date; end: Date } {
  return {
    start: new Date(now.getFullYear(), now.getMonth(), 1),
    end: new Date(now.getFullYear(), now.getMonth() + 1, 1),
  };
}

/** 日期时间 → datetime-local 输入值（本地时区 yyyy-MM-ddTHH:mm） */
export function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 月-日 时:分（本地时区，如 01/02 10:30）；非法输入返回「—」 */
export function formatMonthDayTime(value: string | number | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 年-月-日 时:分（本地时区，两位补零）；非法输入返回「—」 */
export function formatFullDateTime(value: string | number | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 本地完整时间（含秒，24 小时制）；空值 / 非法输入返回「—」 */
export function formatDateTimeWithSeconds(
  value: string | number | Date | null | undefined
): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", { hour12: false });
}

/** 本地自然日 yyyy-MM-dd；空值 / 非法输入返回「—」 */
export function formatLocalDateKey(
  value: string | number | Date | null | undefined
): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return dateKey(d);
}

/** 本地日期时间 yyyy-MM-dd HH:mm（小票 / 复制文本用） */
export function formatLocalDateTime(value: string | number | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

/** 统计区间摘要文案：统计周期：xxx（起 ~ 止，共 N 天） */
export function formatPeriodSummary(range: {
  periodLabel: string;
  startLabel: string;
  endLabel: string;
  days: number;
}): string {
  return `统计周期：${range.periodLabel}（${range.startLabel} ~ ${range.endLabel}，共 ${range.days} 天）`;
}
