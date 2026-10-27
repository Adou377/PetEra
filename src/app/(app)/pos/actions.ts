// 收银台模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/pos.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  PosCatalog,
  PosConfig,
  PosStaff,
  PosMember,
  PosPackage,
  SettleOrderInput,
  SettlePendingInput,
  SettleActionResult,
  PendingOrderView,
  PendingOrderData,
  HoldOrderView,
  HoldOrderData,
  HoldCreateInput,
  HoldActionResult,
} from "@/lib/contract/pos";

export type {
  PosCatalog,
  PosConfig,
  PosStaff,
  PosMember,
  PosPackage,
  SettleOrderInput,
  SettlePendingInput,
  SettleResult,
  SettleActionResult,
  PendingOrderView,
  PendingOrderLine,
  PendingOrderData,
  HoldItemSnapshot,
  HoldOrderView,
  HoldOrderData,
  HoldCreateInput,
  HoldActionResult,
} from "@/lib/contract/pos";

export async function getPosCatalog(): Promise<PosCatalog> {
  return invoke<PosCatalog>(Channel.posCatalog);
}

export async function getPosConfig(): Promise<PosConfig> {
  return invoke<PosConfig>(Channel.posConfig);
}

// P0-3：可选销售员
export async function listPosStaff(): Promise<PosStaff[]> {
  return invoke<PosStaff[]>(Channel.posStaffList);
}

export async function searchMembers(query: string): Promise<PosMember[]> {
  return invoke<PosMember[]>(Channel.posSearchMembers, { query });
}

export async function getMemberPackages(memberId: string): Promise<PosPackage[]> {
  return invoke<PosPackage[]>(Channel.posMemberPackages, { memberId });
}

export async function settleOrder(
  input: SettleOrderInput
): Promise<SettleActionResult> {
  return invoke<SettleActionResult>(Channel.posSettleOrder, input);
}

export async function listPendingOrders(): Promise<PendingOrderView[]> {
  return invoke<PendingOrderView[]>(Channel.posListPending);
}

export async function getPendingOrder(orderId: string): Promise<PendingOrderData> {
  return invoke<PendingOrderData>(Channel.posGetPending, { orderId });
}

export async function settlePendingOrder(
  input: SettlePendingInput
): Promise<SettleActionResult> {
  return invoke<SettleActionResult>(Channel.posSettlePending, input);
}

// ============ 挂单 / 取单 ============

export async function createHoldOrder(
  input: HoldCreateInput
): Promise<HoldActionResult> {
  return invoke<HoldActionResult>(Channel.posHoldCreate, input);
}

export async function listHoldOrders(): Promise<HoldOrderView[]> {
  return invoke<HoldOrderView[]>(Channel.posHoldList);
}

export async function getHoldOrder(id: string): Promise<HoldOrderData> {
  return invoke<HoldOrderData>(Channel.posHoldGet, { id });
}

export async function cancelHoldOrder(id: string): Promise<HoldActionResult> {
  return invoke<HoldActionResult>(Channel.posHoldCancel, { id });
}