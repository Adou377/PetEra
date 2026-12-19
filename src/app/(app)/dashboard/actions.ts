// 经营看板模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/dashboard.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type { DashboardData, DashboardRangeInput, ExportGoodsRow } from "@/lib/contract/dashboard";

export type {
  DashboardData,
  DashboardProfit,
  DashboardRange,
  DashboardRangeInput,
  DashboardRangePreset,
  ExportGoodsRow,
} from "@/lib/contract/dashboard";

export async function getDashboardDataAction(
  range?: DashboardRangeInput
): Promise<DashboardData> {
  return invoke<DashboardData>(Channel.dashboardOverview, range);
}

// P1-F：导出商品销售汇总（按所选时间范围）
export async function getExportGoodsSummary(
  range?: DashboardRangeInput
): Promise<ExportGoodsRow[]> {
  return invoke<ExportGoodsRow[]>(Channel.dashboardExportGoods, range);
}
