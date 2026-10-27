// 经营看板模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/dashboard.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type { DashboardData, WeeklyReport, ExportGoodsRow } from "@/lib/contract/dashboard";

export type { DashboardData, WeeklyReport, ExportGoodsRow } from "@/lib/contract/dashboard";

export async function getDashboardDataAction(): Promise<DashboardData> {
  return invoke<DashboardData>(Channel.dashboardOverview);
}

// P1-F：经营周报
export async function getWeeklyReport(): Promise<WeeklyReport> {
  return invoke<WeeklyReport>(Channel.dashboardWeeklyReport);
}

// P1-F：导出商品销售汇总
export async function getExportGoodsSummary(days = 7): Promise<ExportGoodsRow[]> {
  return invoke<ExportGoodsRow[]>(Channel.dashboardExportGoods, { days });
}