// 系统设置模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/settings.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  SettingsData,
  StoreInfoInput,
  UpdateBillingInput,
  UpdatePrefsInput,
  UpdateMemberRulesInput,
  StaffView,
  CreateStaffInput,
  ActionResult,
  StaffPermissionsView,
  SetStaffPermissionsInput,
  AuditLogFilter,
  AuditLogListResult,
} from "@/lib/contract/settings";

export type {
  StoreInfo,
  BillingRules,
  PosPrefs,
  MemberRules,
  SettingsData,
  StoreInfoInput,
  UpdateBillingInput,
  UpdatePrefsInput,
  UpdateMemberRulesInput,
  StaffView,
  CreateStaffInput,
  ToggleStaffInput,
  ActionResult,
  StaffPermissionsView,
  SetStaffPermissionsInput,
  AuditLogView,
  AuditLogFilter,
  AuditLogListResult,
  PERMISSION_DEFS,
} from "@/lib/contract/settings";

export async function getSettings(): Promise<SettingsData> {
  return invoke<SettingsData>(Channel.settingsGet);
}

export async function updateStoreInfo(input: StoreInfoInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsUpdateStore, input);
}

export async function updateBillingRules(input: UpdateBillingInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsUpdateBilling, input);
}

export async function updatePrefs(input: UpdatePrefsInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsUpdatePrefs, input);
}

export async function updateMemberRules(input: UpdateMemberRulesInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsUpdateMemberRules, input);
}

export async function listStaff(): Promise<StaffView[]> {
  return invoke<StaffView[]>(Channel.settingsStaffList);
}

export async function createStaff(input: CreateStaffInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsStaffCreate, input);
}

export async function toggleStaffActive(id: string, active: boolean): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsStaffToggle, { id, active });
}

// ============ P1-E：员工细粒度权限 + 审计日志 ============

export async function getStaffPermissions(userId?: string): Promise<StaffPermissionsView[]> {
  return invoke<StaffPermissionsView[]>(Channel.settingsStaffPermissionsGet, { userId });
}

export async function setStaffPermissions(input: SetStaffPermissionsInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsStaffPermissionsSet, input);
}

export async function listAuditLogs(filter?: AuditLogFilter): Promise<AuditLogListResult> {
  return invoke<AuditLogListResult>(Channel.auditLogList, filter ?? {});
}