// 支出管理模块 · 渲染进程 wrapper（P1-C）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  ExpenseExportRow,
  ProfitReport,
  ProfitTrend,
  FinanceRangeInput,
} from "@/lib/contract/finance";

export type * from "@/lib/contract/finance";

export const addExpense = createInvoke<AddExpenseResult, AddExpenseInput>(
  Channel.financeAddExpense
);

export async function listExpenses(
  input?: ListExpensesInput
): Promise<ExpenseListResult> {
  return invoke<ExpenseListResult>(Channel.financeListExpenses, input ?? {});
}

export async function deleteExpense(id: string): Promise<AddExpenseResult> {
  return invoke<AddExpenseResult>(Channel.financeDeleteExpense, { id });
}

/**
 * 利润报表数据（按所选周期）。
 *
 * ⚠️ 页面**不再直接展示**利润报表（已在经营看板呈现），
 * 仅供「导出利润表」按需取数。数据源与看板**完全同源**（同一内核）。
 */
export async function getProfitReport(
  range?: FinanceRangeInput
): Promise<ProfitReport> {
  return invoke<ProfitReport>(Channel.financeProfitReport, range ?? { preset: "thisMonth" });
}

export async function getProfitDaily(
  range?: FinanceRangeInput
): Promise<ProfitTrend> {
  return invoke<ProfitTrend>(Channel.financeProfitDaily, range ?? { preset: "thisMonth" });
}

/** 支出流水导出（按所选自然周期，导出全部记录而非当前页） */
export async function exportExpenses(
  range?: FinanceRangeInput
): Promise<ExpenseExportRow[]> {
  return invoke<ExpenseExportRow[]>(
    Channel.financeExportExpenses,
    range ?? { preset: "thisMonth" }
  );
}
