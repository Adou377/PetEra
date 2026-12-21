// 系统设置模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/settings.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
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

export type * from "@/lib/contract/settings";

export const getSettings = createInvoke<SettingsData>(Channel.settingsGet);

export const updateStoreInfo = createInvoke<ActionResult, StoreInfoInput>(
  Channel.settingsUpdateStore
);

export const updateBillingRules = createInvoke<ActionResult, UpdateBillingInput>(
  Channel.settingsUpdateBilling
);

export const updatePrefs = createInvoke<ActionResult, UpdatePrefsInput>(
  Channel.settingsUpdatePrefs
);

export const updateMemberRules = createInvoke<
  ActionResult,
  UpdateMemberRulesInput
>(Channel.settingsUpdateMemberRules);

// ============ 员工名册（非登录账号） ============

export const listStaff = createInvoke<StaffView[]>(Channel.settingsStaffList);

export const createStaff = createInvoke<ActionResult, CreateStaffInput>(
  Channel.settingsStaffCreate
);

export const updateStaff = createInvoke<ActionResult, UpdateStaffInput>(
  Channel.settingsStaffUpdate
);

export async function toggleStaffActive(id: string, active: boolean): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.settingsStaffToggle, { id, active });
}
