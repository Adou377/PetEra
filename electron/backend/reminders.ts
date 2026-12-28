// 智能提醒业务 handler（P0-T4）
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { scanReminders } from "@/lib/reminders";
import type { Ctx } from "../src/ipc";
import type {
  ReminderListInput,
  ReminderListResult,
  ReminderActionResult,
  ReminderScanResult,
} from "@/lib/contract/reminders";

const listSchema = z.object({
  status: z.enum(["PENDING", "DONE", "DISMISSED", "ALL"]).optional(),
  skip: z.number().int().min(0).optional(),
  take: z.number().int().min(1).max(200).optional(),
});

export async function listReminders(
  args: ReminderListInput | undefined,
  _ctx: Ctx
): Promise<ReminderListResult> {
  const parsed = listSchema.safeParse(args ?? {});
  const status = parsed.success ? parsed.data.status ?? "PENDING" : "PENDING";
  const skip = parsed.success ? parsed.data.skip ?? 0 : 0;
  const take = parsed.success ? parsed.data.take ?? 20 : 20;

  const where = status === "ALL" ? undefined : { status };
  const [rows, total] = await Promise.all([
    prisma.reminder.findMany({
      where,
      // 状态倒序：PENDING > DONE > DISMISSED，实现待处理置顶；同组内按到期时间升序
      orderBy:
        status === "ALL"
          ? [{ status: "desc" }, { dueAt: "asc" }, { createdAt: "asc" }]
          : [{ dueAt: "asc" }, { createdAt: "asc" }],
      skip,
      take,
    }),
    prisma.reminder.count({ where }),
  ]);

  return {
    total,
    reminders: rows.map((r) => ({
      id: r.id,
      refKey: r.refKey,
      type: r.type,
      status: r.status,
      title: r.title,
      detail: r.detail,
      dueAt: r.dueAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      memberId: r.memberId,
      petId: r.petId,
      productId: r.productId,
    })),
  };
}

const idSchema = z.object({ id: z.string().min(1) });

/**
 * 标记完成 / 忽略的统一实现。
 *
 * 历史上用 `updateMany({ where: { id, status: "PENDING" } })` 后**不看 count 就返回成功**，
 * 对已处理过的提醒重复操作也照样提示「已更新」—— 假成功。
 * 现在按实际影响行数返回真实结果：已被处理过的提醒给出明确原因。
 */
async function resolveReminder(
  id: string,
  next: "DONE" | "DISMISSED",
  label: string
): Promise<ReminderActionResult> {
  try {
    const r = await prisma.reminder.updateMany({
      where: { id, status: "PENDING" },
      data: { status: next, resolvedAt: new Date() },
    });
    if (r.count > 0) return { ok: true };

    // 没更新到：提醒不存在，或已被处理过
    const exists = await prisma.reminder.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!exists) return { ok: false, error: "提醒不存在" };
    const already =
      exists.status === "DONE"
        ? "已完成"
        : exists.status === "DISMISSED"
          ? "已忽略"
          : "已处理";
    return { ok: false, error: `该提醒${already}，无需重复${label}` };
  } catch {
    return { ok: false, error: `${label}失败` };
  }
}

export async function markReminderDone(
  args: { id: string },
  _ctx: Ctx
): Promise<ReminderActionResult> {
  const parsed = idSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  return resolveReminder(parsed.data.id, "DONE", "完成");
}

export async function dismissReminder(
  args: { id: string },
  _ctx: Ctx
): Promise<ReminderActionResult> {
  const parsed = idSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  return resolveReminder(parsed.data.id, "DISMISSED", "忽略");
}

// 手动触发扫描（仅 BOSS）
export async function scanNow(
  _args: unknown,
  _ctx: Ctx
): Promise<ReminderScanResult> {
  try {
    const result = await scanReminders();
    return {
      ok: true,
      created: result.created,
      resolved: result.resolved,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "提醒扫描失败",
    };
  }
}
