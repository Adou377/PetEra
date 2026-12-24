// 系统设置模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

import type { MemberLevelConfig } from "@/lib/member-level";

export type StoreInfo = {
  storeName: string;
  phone: string | null;
};

export type BillingRules = {
  boardingDefaultDeposit: number;
  // 按规格预设的寄养日价（元），0 表示未设置
  boardingSmallDailyRate: number;
  boardingMediumDailyRate: number;
  boardingLargeDailyRate: number;
};

// 收银/提醒等运营偏好（P0 迭代新增）
export type PosPrefs = {
  reminderEnabled: boolean;
};

// 会员体系规则（储值即会员）
export type MemberRules = {
  memberValidMonths: number;
  suspendBenefitOnZeroBalance: boolean;
  requireFullBalancePay: boolean;
  renewRequireLevelThreshold: boolean;
  memberExpiryReminderDays: number;
  refundPrincipalOnly: boolean;
  refundDeductUsedDiscount: boolean;
  refundFeeRate: number;
  // 等级名称 / 充值门槛（分）/ 保级门槛（分）/ 折扣率；null 配置时返回内置默认值
  levels: MemberLevelConfig[];
};

export type SettingsData = {
  store: StoreInfo;
  billing: BillingRules;
  prefs: PosPrefs;
  member: MemberRules;
};

export type UpdateMemberRulesInput = Partial<MemberRules>;

export type StoreInfoInput = {
  storeName: string;
  phone?: string | null;
};

export type UpdateBillingInput = {
  boardingDefaultDeposit?: number;
  boardingSmallDailyRate?: number;
  boardingMediumDailyRate?: number;
  boardingLargeDailyRate?: number;
};

export type UpdatePrefsInput = {
  reminderEnabled?: boolean;
};

// ============ 员工名册（非登录账号） ============

export type StaffView = {
  id: string;
  name: string;
  phone: string | null;
  // 岗位 / 职位
  position: string | null;
  // 入职日期（ISO 日期，可空）
  hireDate: string | null;
  // 月底薪（元，仅录入展示）
  baseSalary: number;
  active: boolean;
  note: string | null;
  createdAt: string;
};

export type CreateStaffInput = {
  name: string;
  phone?: string | null;
  position?: string | null;
  hireDate?: string | null;
  baseSalary?: number;
  note?: string | null;
  active?: boolean;
};

export type UpdateStaffInput = CreateStaffInput & { id: string };

export type ToggleStaffInput = {
  id: string;
  active: boolean;
};

export type ActionResult = { ok: true } | { ok: false; error: string };
