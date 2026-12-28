// 员工在职状态口径（纯函数，零依赖）：设置页 / 提成页共用同一份判定，避免各写各的。
//
// 三态语义：
//   ACTIVE   在职：active=true 且未办理离职
//   INACTIVE 已停用：active=false 且未办理离职（临时禁用，可恢复）
//   RESIGNED 已离职：已办理离职（终态，带离职日期；可撤销恢复在职）

export type StaffStatus = "ACTIVE" | "INACTIVE" | "RESIGNED";

export type StaffStatusView = {
  status: StaffStatus;
  /** 展示文案 */
  label: string;
};

export type StaffStatusLike = {
  active: boolean;
  /** 离职日期（ISO 日期，可空） */
  leaveDate: string | null;
};

/** 判定员工在职状态 */
export function staffStatus(staff: StaffStatusLike): StaffStatus {
  if (staff.leaveDate) return "RESIGNED";
  return staff.active ? "ACTIVE" : "INACTIVE";
}

/** 状态展示文案 */
export function staffStatusLabel(status: StaffStatus): string {
  if (status === "RESIGNED") return "已离职";
  if (status === "INACTIVE") return "已停用";
  return "在职";
}

/** 解析 ISO 日期（yyyy-MM-dd）为本地零点 Date；非法值返回 null */
export function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/** 今天（本地零点） */
export function todayStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** 格式化为 yyyy-MM-dd（本地时区，不用 toISOString 以免时区偏移） */
export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Date → 本地自然日 yyyy-MM-dd。
 * 主进程与渲染进程共用：数据库里的本地零点转 UTC 会退一天，
 * 统一用本地分量拼串，避免界面显示差一天。
 */
export function formatLocalDate(date: Date | null | undefined): string | null {
  if (!date) return null;
  return formatIsoDate(date);
}

/**
 * 在职时长文案：如「1 年 3 个月」「3 天」。
 * startDate 为空（未填入职日期）时返回 null；endDate 为空时按今天计算。
 */
export function formatTenure(
  startDate: string | null | undefined,
  endDate?: string | null
): string | null {
  const start = parseIsoDate(startDate);
  if (!start) return null;
  const end = endDate ? parseIsoDate(endDate) ?? todayStart() : todayStart();
  if (end.getTime() < start.getTime()) return null;

  let months =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  // 未满整月的部分按天数补（月内不足 15 天算不足一个月）
  if (end.getDate() < start.getDate()) months -= 1;
  if (months < 0) months = 0;

  if (months === 0) {
    const days = Math.round((end.getTime() - start.getTime()) / 86400000);
    return days <= 0 ? "今天" : `${days} 天`;
  }
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${rest} 个月`;
  return rest === 0 ? `${years} 年` : `${years} 年 ${rest} 个月`;
}
