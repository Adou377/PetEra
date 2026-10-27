// 积分兑换模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/redemption.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  RedemptionCatalog,
  RedeemMember,
  RedeemProductInput,
  RedeemProductResult,
} from "@/lib/contract/redemption";

export type {
  RedeemableProduct,
  RedemptionRecord,
  RedemptionCatalog,
  RedeemMember,
  RedeemProductInput,
  RedeemProductResult,
} from "@/lib/contract/redemption";

export async function getRedemptionCatalog(): Promise<RedemptionCatalog> {
  return invoke<RedemptionCatalog>(Channel.redemptionList);
}

export async function searchRedeemMembers(query: string): Promise<RedeemMember[]> {
  return invoke<RedeemMember[]>("redemption:searchMembers", { query });
}

export async function redeemProduct(input: RedeemProductInput): Promise<RedeemProductResult> {
  return invoke<RedeemProductResult>(Channel.redemptionRedeem, input);
}