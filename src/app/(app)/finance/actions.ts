// 财务模块 · 渲染进程 wrapper（P1-C）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  ProfitReport,
  ProfitTrend,
} from "@/lib/contract/finance";
import type { FinanceRangeInput } from "@/lib/contract/finance";

export type {
  ExpenseView,
  ExpenseRange,
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  ProfitReport,
  ProfitDailyPoint,
  ProfitTrend,
  FinanceRange,
  FinanceRangeInput,
  FinanceRangePreset,
} from "@/lib/contract/finance";

export async function addExpense(input: AddExpenseInput): Promise<AddExpenseResult> {
  return invoke<AddExpenseResult>(Channel.financeAddExpense, input);
}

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
