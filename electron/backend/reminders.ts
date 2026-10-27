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

export async function markReminderDone(
  args: { id: string },
  _ctx: Ctx
): Promise<ReminderActionResult> {
  const parsed = idSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  try {
    await prisma.reminder.updateMany({
      where: { id: parsed.data.id, status: "PENDING" },
      data: { status: "DONE", resolvedAt: new Date() },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "标记失败" };
  }
}

export async function dismissReminder(
  args: { id: string },
  _ctx: Ctx
): Promise<ReminderActionResult> {
  const parsed = idSchema.safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };
  try {
    await prisma.reminder.updateMany({
      where: { id: parsed.data.id, status: "PENDING" },
      data: { status: "DISMISSED", resolvedAt: new Date() },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "忽略失败" };
  }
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
      disabled: result.disabled,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "提醒扫描失败",
    };
  }
}
