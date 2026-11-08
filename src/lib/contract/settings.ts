// 系统设置模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

import type { MemberLevelConfig } from "@/lib/member-level";

export type StoreInfo = {
  storeName: string;
  phone: string | null;
  businessHours: string | null;
};

export type BillingRules = {
  boardingDefaultDeposit: number;
};

// 收银/提醒等运营偏好（P0 迭代新增）
export type PosPrefs = {
  reminderEnabled: boolean;
  // 允许店员（STAFF）手动折扣/抹零；BOSS 不受限
  allowManualDiscount: boolean;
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
  businessHours?: string | null;
};

export type UpdateBillingInput = {
  boardingDefaultDeposit: number;
};

export type UpdatePrefsInput = {
  reminderEnabled?: boolean;
  allowManualDiscount?: boolean;
};

export type StaffView = {
  id: string;
  name: string;
  username: string;
  phone: string | null;
  role: "BOSS" | "STAFF";
  active: boolean;
};

export type CreateStaffInput = {
  name: string;
  username: string;
  phone?: string | null;
  password: string;
  role: "BOSS" | "STAFF";
};

export type ToggleStaffInput = {
  id: string;
  active: boolean;
};

export type ActionResult = { ok: true } | { ok: false; error: string };

// ============ P1-E：细粒度权限 + 审计日志 ============

// 权限点清单（P1 最小集合）
export const PERMISSION_DEFS: { key: string; label: string; desc: string }[] = [
  { key: "inventory.manage", label: "库存管理", desc: "商品/分类/入库/出库/报损/阈值" },
  { key: "inventory.stocktake", label: "库存盘点", desc: "盘点单创建/确认/取消" },
  { key: "finance.expense", label: "费用管理", desc: "费用录入/删除" },
  { key: "finance.report", label: "利润报表", desc: "查看利润报表/导出" },
  { key: "marketing.coupon", label: "营销发券", desc: "券模板/发券/停用" },
  { key: "member.balance", label: "会员储值", desc: "会员储值操作" },
  { key: "order.refund", label: "订单退款", desc: "订单退款" },
  { key: "settings.manage", label: "系统设置", desc: "店铺设置/员工管理" },
];

export type StaffPermissionsView = {
  userId: string;
  permissions: string[];
};

export type SetStaffPermissionsInput = {
  userId: string;
  permissions: string[];
};

export type AuditLogView = {
  id: string;
  userId: string | null;
  userName: string | null;
  action: string;
  actionLabel: string;
  targetType: string | null;
  targetId: string | null;
  /** 目标的人类可读名称（如会员名、订单号、商品名），由后端关联查询得到 */
  targetLabel: string | null;
  summary: string | null;
  createdAt: string;
};

export type AuditLogFilter = {
  userId?: string;
  action?: string;
  /** 关键词：动作代码 / 动作中文名 / 摘要 / 操作人姓名 */
  keyword?: string;
  days?: number; // 时间范围（最近 N 天）
  skip?: number;
  take?: number;
};

export type AuditLogListResult = { logs: AuditLogView[]; total: number };