// 财务模块 · 渲染进程 wrapper（P1-C）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  ProfitReport,
  ProfitDailyPoint,
} from "@/lib/contract/finance";

export type {
  ExpenseView,
  AddExpenseInput,
  AddExpenseResult,
  ListExpensesInput,
  ExpenseListResult,
  ProfitReport,
  ProfitDailyPoint,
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

export async function getProfitReport(days = 30): Promise<ProfitReport> {
  return invoke<ProfitReport>(Channel.financeProfitReport, { days });
}

export async function getProfitDaily(days = 7): Promise<ProfitDailyPoint[]> {
  return invoke<ProfitDailyPoint[]>(Channel.financeProfitDaily, { days });
}