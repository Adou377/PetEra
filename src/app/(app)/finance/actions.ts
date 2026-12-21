// 财务模块 · 渲染进程 wrapper（P1-C）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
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
