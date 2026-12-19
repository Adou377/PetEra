// 经营看板业务 handler（迁移自 src/app/(app)/dashboard/actions.ts 服务端函数体）
// 所有统计均按所选时间范围（近1周/近1月/近3月/近1年/自定义区间）聚合。
// getDashboardData 内已自行完成 Decimal→Number、日期聚合等纯 JSON 输出，无需再包 toSerializable。
import { getDashboardData, getExportGoodsSummary } from "@/lib/dashboard";
import type { Ctx } from "../src/ipc";
import type { DashboardData, DashboardRangeInput, ExportGoodsRow } from "@/lib/contract/dashboard";

export async function getDashboardDataAction(
  args: DashboardRangeInput | undefined,
  _ctx: Ctx
): Promise<DashboardData> {
  return getDashboardData(args);
}

// P1-F：导出商品销售汇总（按所选时间范围）
export async function getExportGoodsSummaryAction(
  args: DashboardRangeInput | undefined,
  _ctx: Ctx
): Promise<ExportGoodsRow[]> {
  return getExportGoodsSummary(args);
}
