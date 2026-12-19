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
  UpdateStaffInput,
  ActionResult,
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
  UpdateStaffInput,
  ToggleStaffInput,
  ActionResult,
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

// ============ 员工名册（非登录账号） ============

export async function listStaff(): Promise<StaffView[]> {
  return invoke<StaffView[]>(Channel.settingsStaffList);
}

export async function createStaff(input: CreateStaffInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsStaffCreate, input);
}

export async function updateStaff(input: UpdateStaffInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsStaffUpdate, input);
}

export async function toggleStaffActive(id: string, active: boolean): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsStaffToggle, { id, active });
}
