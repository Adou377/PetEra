// 员工提成模块 · 渲染进程 wrapper
// 原函数体已迁移至 electron/backend/commission.ts，此处通过 IPC 调用主进程。
// 计算内核在 @/lib/commission（纯函数），看板与提成页共用同一份口径。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  CommissionDetailView,
  CommissionOverview,
  CommissionOverviewInput,
  CommissionPeriodResult,
  CommissionPeriodView,
  CommissionRangeInput,
} from "@/lib/contract/commission";

export type * from "@/lib/contract/commission";

/** 提成概览：周期 + 汇总 + 员工汇总 + 明细（明细分页） */
export async function getCommissionOverview(
  input?: CommissionOverviewInput
): Promise<CommissionOverview> {
  return invoke<CommissionOverview>(Channel.commissionOverview, input ?? { preset: "thisMonth" });
}

/** 导出计提明细（按周期取全量，不受分页限制） */
export async function exportCommissionDetails(
  input?: CommissionRangeInput
): Promise<CommissionDetailView[]> {
  return invoke<CommissionDetailView[]>(Channel.commissionExportDetails, input ?? { preset: "thisMonth" });
}

/** 结算单列表（可按结算月过滤） */
export async function listCommissionPeriods(
  input?: { period?: string }
): Promise<CommissionPeriodView[]> {
  return invoke<CommissionPeriodView[]>(Channel.commissionPeriods, input ?? {});
}

/** 生成结算单草稿（幂等：已存在则复用） */
export const generateCommissionPeriod = createInvoke<
  CommissionPeriodResult,
  { staffId: string; period: string; note?: string }
>(Channel.commissionGeneratePeriod);

/** 锁定结算单（DRAFT → CONFIRMED） */
export const confirmCommissionPeriod = createInvoke<
  CommissionPeriodResult,
  { id: string }
>(Channel.commissionConfirmPeriod);

/** 标记已发放（CONFIRMED → PAID） */
export const markCommissionPeriodPaid = createInvoke<
  CommissionPeriodResult,
  { id: string }
>(Channel.commissionMarkPaid);

/** 作废结算单（→ VOID） */
export const voidCommissionPeriod = createInvoke<
  CommissionPeriodResult,
  { id: string; reason?: string }
>(Channel.commissionVoidPeriod);

/** 重置结算单（按当前计算重算快照，回到 DRAFT） */
export const resetCommissionPeriod = createInvoke<
  CommissionPeriodResult,
  { id: string }
>(Channel.commissionResetPeriod);

/** 删除草稿结算单（仅 DRAFT；已锁定 / 已发放不可删，只能作废） */
export const deleteCommissionPeriod = createInvoke<
  CommissionPeriodResult,
  { id: string }
>(Channel.commissionDeletePeriod);
