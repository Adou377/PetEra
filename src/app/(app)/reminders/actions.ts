// 智能提醒模块 · 渲染进程 wrapper（通过 IPC 调用主进程 electron/backend/reminders.ts）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  ReminderListInput,
  ReminderListResult,
  ReminderActionResult,
  ReminderScanResult,
} from "@/lib/contract/reminders";

export type {
  ReminderType,
  ReminderStatus,
  ReminderView,
  ReminderListInput,
  ReminderListResult,
  ReminderActionResult,
  ReminderScanResult,
} from "@/lib/contract/reminders";

export async function listReminders(
  input?: ReminderListInput
): Promise<ReminderListResult> {
  return invoke<ReminderListResult>(Channel.reminderList, input ?? {});
}

export async function markReminderDone(id: string): Promise<ReminderActionResult> {
  return invoke<ReminderActionResult>(Channel.reminderMarkDone, { id });
}

export async function dismissReminder(id: string): Promise<ReminderActionResult> {
  return invoke<ReminderActionResult>(Channel.reminderDismiss, { id });
}

export async function scanRemindersNow(): Promise<ReminderScanResult> {
  return invoke<ReminderScanResult>(Channel.reminderScan);
}
