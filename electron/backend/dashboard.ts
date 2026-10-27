// 经营看板业务 handler（迁移自 src/app/(app)/dashboard/actions.ts 服务端函数体）
// requireRole("BOSS") 由 dispatcher 的 role 选项拦截替代（channel 注册时 role: BOSS）。
// getDashboardData 内已自行完成 Decimal→Number、日期聚合等纯 JSON 输出，无需再包 toSerializable。
import { getDashboardData, getWeeklyReport, getExportGoodsSummary } from "@/lib/dashboard";
import type { Ctx } from "../src/ipc";
import type { DashboardData, WeeklyReport, ExportGoodsRow } from "@/lib/contract/dashboard";

export async function getDashboardDataAction(_args: unknown, _ctx: Ctx): Promise<DashboardData> {
  return getDashboardData();
}

// P1-F：经营周报（近 7 天）
export async function getWeeklyReportAction(_args: unknown, _ctx: Ctx): Promise<WeeklyReport> {
  return getWeeklyReport();
}

// P1-F：导出商品销售汇总
export async function getExportGoodsSummaryAction(
  args: { days?: number },
  _ctx: Ctx
): Promise<ExportGoodsRow[]> {
  return getExportGoodsSummary(args?.days ?? 7);
}