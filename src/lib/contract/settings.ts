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
  member: MemberRules;
};

export type UpdateMemberRulesInput = Partial<MemberRules>;

/** 账号资料：语义化 DTO，传输形式与表单解耦（联网化护栏） */
export type AccountProfile = {
  /** 昵称，1~30 字（去首尾空格） */
  name: string;
  /** 压缩后的头像 data URL；null 表示恢复默认头像 */
  avatarDataUrl: string | null;
};

export type StoreInfoInput = {
  storeName: string;
  phone?: string | null;
  accountProfile?: AccountProfile;
};

export type UpdateBillingInput = {
  boardingDefaultDeposit?: number;
  boardingSmallDailyRate?: number;
  boardingMediumDailyRate?: number;
  boardingLargeDailyRate?: number;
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
  // 离职日期（ISO 日期，可空）；非空 = 已离职
  leaveDate: string | null;
  // 离职原因（主动离职 / 合同到期 / 试用期未通过 / 解雇 / 其他）
  leaveReason: string | null;
  // 离职备注 / 交接说明
  leaveNote: string | null;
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

/** 办理离职入参 */
export type ResignStaffInput = {
  id: string;
  /** 离职日期 yyyy-MM-dd（本地日期，不得晚于今天） */
  leaveDate: string;
  /** 离职原因（选填） */
  leaveReason?: string | null;
  /** 离职备注 / 交接说明（选填） */
  leaveNote?: string | null;
};

/** 撤销离职（恢复在职）入参 */
export type ReinstateStaffInput = {
  id: string;
};

/** 离职预检：办理前告知老板还有哪些未了结事项 */
export type StaffResignPreview = {
  staffId: string;
  /** 未发放的提成结算单数量（DRAFT / CONFIRMED） */
  unpaidPeriods: number;
  /** 未发放提成金额（元） */
  unpaidCommission: number;
  /** 在住寄养单数（仍需该员工服务） */
  activeBoardings: number;
  /** 未完成预约单数（PENDING / CONFIRMED / CHECKED_IN 且未结束） */
  openAppointments: number;
};

/** 办理离职结果 */
export type ResignStaffResult =
  | {
      ok: true;
      /** 离职月份 yyyy-MM */
      period: string;
      /** 自动生成的离职月提成结算单草稿 id（无提成时为 null） */
      periodId: string | null;
      /** 自动生成的结算单金额（元） */
      periodCommission: number;
      /** 结算单是复用已有记录（而非新建） */
      periodReused: boolean;
      /** 办理后仍未发放的提成结算单数量 */
      unpaidPeriods: number;
      /** 办理后仍未发放的提成金额（元） */
      unpaidCommission: number;
    }
  | { ok: false; error: string };

export type ActionResult = { ok: true } | { ok: false; error: string };
