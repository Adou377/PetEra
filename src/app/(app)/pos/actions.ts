// 收银台模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/pos.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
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
  MemberCheckedInBoarding,
} from "@/lib/contract/pos";

export type * from "@/lib/contract/pos";

export const getPosCatalog = createInvoke<PosCatalog>(Channel.posCatalog);

// 可选销售员（员工名册）
export const listPosStaff = createInvoke<PosStaff[]>(Channel.posStaffList);

export async function searchMembers(query: string): Promise<PosMember[]> {
  return invoke<PosMember[]>(Channel.posSearchMembers, { query });
}

// 按 id 取收银台会员视图（寄养页跳转收银台带入草稿用）
export async function getPosMemberById(memberId: string): Promise<PosMember | null> {
  return invoke<PosMember | null>(Channel.posGetMember, { memberId });
}

export async function getMemberPackages(memberId: string): Promise<PosPackage[]> {
  return invoke<PosPackage[]>(Channel.posMemberPackages, { memberId });
}

// 会员名下在住寄养（收银台在住寄养卡片）
export async function listMemberCheckedInBoardings(
  memberId: string
): Promise<MemberCheckedInBoarding[]> {
  return invoke<MemberCheckedInBoarding[]>(Channel.posMemberBoardings, { memberId });
}

export const settleOrder = createInvoke<SettleActionResult, SettleOrderInput>(
  Channel.posSettleOrder
);

// ============ 待结算（挂单 / 预约签到统一入口） ============

export const createPendingOrder = createInvoke<
  PendingActionResult,
  PendingCreateInput
>(Channel.posPendingCreate);

export const listPendingOrders = createInvoke<PendingOrderView[]>(
  Channel.posListPending
);

export async function getPendingOrder(orderId: string): Promise<PendingOrderData> {
  return invoke<PendingOrderData>(Channel.posGetPending, { orderId });
}

export async function cancelPendingOrder(orderId: string): Promise<PendingActionResult> {
  return invoke<PendingActionResult>(Channel.posPendingCancel, { orderId });
}
