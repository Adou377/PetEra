// 收银台模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/pos.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  PosCatalog,
  PosStaff,
  PosMember,
  PosPackage,
  SettleOrderInput,
  SettleActionResult,
  PendingOrderView,
  PendingOrderData,
  PendingCreateInput,
  PendingActionResult,
} from "@/lib/contract/pos";

export type {
  PosCatalog,
  PosStaff,
  PosMember,
  PosPackage,
  SettleOrderInput,
  SettleResult,
  SettleActionResult,
  PendingOrderView,
  PendingOrderSource,
  PendingOrderLine,
  PendingOrderData,
  PendingCreateInput,
  PendingActionResult,
} from "@/lib/contract/pos";

export async function getPosCatalog(): Promise<PosCatalog> {
  return invoke<PosCatalog>(Channel.posCatalog);
}

// 可选销售员（员工名册）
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

// ============ 待结算（挂单 / 预约签到统一入口） ============

export async function createPendingOrder(
  input: PendingCreateInput
): Promise<PendingActionResult> {
  return invoke<PendingActionResult>(Channel.posPendingCreate, input);
}

export async function listPendingOrders(): Promise<PendingOrderView[]> {
  return invoke<PendingOrderView[]>(Channel.posListPending);
}

export async function getPendingOrder(orderId: string): Promise<PendingOrderData> {
  return invoke<PendingOrderData>(Channel.posGetPending, { orderId });
}

export async function cancelPendingOrder(orderId: string): Promise<PendingActionResult> {
  return invoke<PendingActionResult>(Channel.posPendingCancel, { orderId });
}
