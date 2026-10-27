// 交班/日结业务 handler（P0-T3）
// 规则：STAFF 只能查看/操作本人班次；BOSS 可查看全部。开/关班返回 ActionResult，
// 查询类 handler 直接抛错（由 dispatcher 序列化回渲染层）。
import { z } from "zod";
import * as shiftLib from "@/lib/shift";
import type { Ctx } from "../src/ipc";
import type {
  ShiftSummary,
  ShiftDetail,
  ShiftListParams,
  ShiftListResult,
  ShiftActionResult,
} from "@/lib/contract/shift";

function requireUserId(ctx: Ctx): string {
  if (!ctx.userId) throw new Error("未登录");
  return ctx.userId;
}

// 当前员工进行中的班次（无则 null）
export async function currentShift(
  _args: unknown,
  ctx: Ctx
): Promise<ShiftSummary | null> {
  const userId = requireUserId(ctx);
  const open = await shiftLib.getOpenShift(userId);
  return open ? shiftLib.getShiftSummary(open.id) : null;
}

const openSchema = z.object({
  openingFloatYuan: z.number().min(0).max(1_000_000).optional(),
});

export async function openShift(args: unknown, ctx: Ctx): Promise<ShiftActionResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const parsed = openSchema.safeParse(args);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  try {
    const data = await shiftLib.openShift({
      staffId: ctx.userId,
      openingFloatYuan: parsed.data.openingFloatYuan,
    });
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "开班失败" };
  }
}

const closeSchema = z.object({
  shiftId: z.string().min(1),
  closingFloatYuan: z.number().min(0).max(1_000_000).nullable().optional(),
  note: z.string().max(200).nullable().optional(),
});

export async function closeShift(args: unknown, ctx: Ctx): Promise<ShiftActionResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const parsed = closeSchema.safeParse(args);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  try {
    const data = await shiftLib.closeShift({
      shiftId: parsed.data.shiftId,
      staffId: ctx.userId,
      isBoss: ctx.role === "BOSS",
      closingFloatYuan: parsed.data.closingFloatYuan,
      note: parsed.data.note,
    });
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "交班失败" };
  }
}

const listSchema = z.object({
  staffId: z.string().optional(),
  status: z.enum(["OPEN", "CLOSED"]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(200).optional(),
  skip: z.number().int().min(0).optional(),
  take: z.number().int().min(1).max(200).optional(),
});

export async function listShifts(args: unknown, ctx: Ctx): Promise<ShiftListResult> {
  const userId = requireUserId(ctx);
  const parsed = listSchema.safeParse(args ?? {});
  const params: ShiftListParams = parsed.success ? parsed.data : {};
  // STAFF 强制只看本人；BOSS 可按 staffId 过滤或看全部
  const staffId = ctx.role === "BOSS" ? params.staffId : userId;
  return shiftLib.listShifts({
    ...(staffId ? { staffId } : {}),
    ...(params.status ? { status: params.status } : {}),
    ...(params.from ? { from: new Date(params.from) } : {}),
    ...(params.to ? { to: new Date(params.to) } : {}),
    limit: params.limit ?? params.take ?? 20,
    skip: params.skip ?? 0,
  });
}

export async function getShift(args: { id: string }, ctx: Ctx): Promise<ShiftDetail> {
  const userId = requireUserId(ctx);
  if (!args?.id) throw new Error("缺少班次 ID");
  const detail = await shiftLib.getShiftDetail(args.id);
  if (ctx.role !== "BOSS" && detail.staffId !== userId)
    throw new Error("无权查看他人班次");
  return detail;
}
