// 智能提醒模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type ReminderType =
  | "BIRTHDAY"
  | "VACCINE"
  | "BOARDING_EXPIRY"
  | "STOCK_LOW"
  | "MEMBER_EXPIRY"
  | "BOARDING_UNSETTLED";

export type ReminderStatus = "PENDING" | "DONE" | "DISMISSED";

export type ReminderView = {
  id: string;
  refKey: string;
  type: ReminderType;
  status: ReminderStatus;
  title: string;
  detail: string | null;
  dueAt: string; // ISO
  createdAt: string; // ISO
  resolvedAt: string | null;
  memberId: string | null;
  petId: string | null;
  productId: string | null;
};

export type ReminderListInput = {
  status?: ReminderStatus | "ALL";
  skip?: number;
  take?: number;
};

export type ReminderListResult = {
  reminders: ReminderView[];
  total: number;
};

export type ReminderUpdateInput = {
  id: string;
};

export type ReminderActionResult =
  | { ok: true }
  | { ok: false; error: string };

export type ReminderScanResult =
  | { ok: true; created: number; resolved: number; disabled: boolean }
  | { ok: false; error: string };
