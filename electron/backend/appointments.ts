// 预约业务 handler（迁移自 src/app/(app)/appointments/actions.ts 服务端函数体）
// requireAuth() 由 dispatcher 鉴权替代：checkInAppointment 的 staffId 改用 ctx.userId。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkInAppointmentLogic } from "@/lib/appointment";
import type { Ctx } from "../src/ipc";
import type {
  AppointmentView,
  AppointmentFormData,
  AppointmentMember,
  CreateAppointmentInput,
  AppointmentCreateResult,
  AppointmentActionResult,
  AppointmentCheckInResult,
} from "@/lib/contract/appointments";

// ============ 预约看板数据 ============

export async function listAppointments(
  args: { rangeStart: string; rangeEnd: string } | undefined,
  _ctx: Ctx
): Promise<AppointmentView[]> {
  const rangeStart = new Date(args?.rangeStart ?? new Date(Date.now() - 30 * 864e5).toISOString());
  const rangeEnd = new Date(args?.rangeEnd ?? new Date(Date.now() + 30 * 864e5).toISOString());

  const items = await prisma.appointment.findMany({
    where: {
      startAt: { gte: rangeStart, lt: rangeEnd },
    },
    orderBy: { startAt: "asc" },
    include: {
      member: { select: { name: true, phone: true } },
      pet: { select: { name: true } },
      staff: { select: { name: true } },
      service: { select: { name: true } },
      cage: { select: { code: true } },
    },
  });

  return items.map((a) => ({
    id: a.id,
    kind: a.kind,
    status: a.status,
    startAt: a.startAt.toISOString(),
    endAt: a.endAt.toISOString(),
    memberName: a.member?.name ?? null,
    memberPhone: a.member?.phone ?? null,
    petName: a.pet?.name ?? null,
    staffName: a.staff?.name ?? null,
    serviceName: a.service?.name ?? null,
    cageCode: a.cage?.code ?? null,
    note: a.note,
    orderId: a.orderId,
  }));
}

// ============ 新建预约表单数据 ============

export async function getAppointmentFormData(
  _args: unknown,
  _ctx: Ctx
): Promise<AppointmentFormData> {
  const [services, staff, freeCages] = await Promise.all([
    prisma.service.findMany({
      where: { status: "ON_SALE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, standardPrice: true, durationMin: true },
    }),
    prisma.user.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.cage.findMany({
      where: { status: "FREE" },
      orderBy: { code: "asc" },
      select: { id: true, code: true, size: true },
    }),
  ]);
  return {
    services: services.map((s) => ({ ...s, standardPrice: Number(s.standardPrice) })),
    staff,
    freeCages,
  };
}

// 会员及其宠物搜索（新建预约选择）
export async function searchAppointmentMembers(
  args: { query: string },
  _ctx: Ctx
): Promise<AppointmentMember[]> {
  const q = args?.query.trim();
  if (!q) return [];
  const members = await prisma.member.findMany({
    where: {
      OR: [
        { name: { contains: q } },
        { phone: { contains: q } },
      ],
    },
    take: 6,
    include: { pets: { select: { id: true, name: true } } },
  });
  return members.map((m) => ({ id: m.id, name: m.name, phone: m.phone, pets: m.pets }));
}

// ============ 新建预约 ============

const createAppointmentSchema = z.object({
  kind: z.enum(["SERVICE", "BOARDING"]),
  memberId: z.string().nullable().optional(),
  petId: z.string().nullable().optional(),
  staffId: z.string().nullable().optional(),
  serviceId: z.string().nullable().optional(),
  cageId: z.string().nullable().optional(),
  startAt: z.string().min(1, "请选择时间"),
  endAt: z.string().min(1, "请选择时间"),
  note: z.string().max(200).nullable().optional(),
});

export async function createAppointment(
  args: CreateAppointmentInput,
  _ctx: Ctx
): Promise<AppointmentCreateResult> {
  const parsed = createAppointmentSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  const startAt = new Date(parsed.data.startAt);
  const endAt = new Date(parsed.data.endAt);
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) {
    return { ok: false, error: "时间范围不正确" };
  }

  const data = parsed.data;

  try {
    const appt = await prisma.appointment.create({
      data: {
        kind: data.kind,
        memberId: data.memberId ?? undefined,
        petId: data.petId ?? undefined,
        staffId: data.staffId ?? undefined,
        serviceId: data.kind === "SERVICE" ? data.serviceId ?? undefined : undefined,
        cageId: data.kind === "BOARDING" ? data.cageId ?? undefined : undefined,
        startAt,
        endAt,
        note: data.note ?? undefined,
        status: "PENDING",
      },
    });
    return { ok: true, id: appt.id };
  } catch {
    return { ok: false, error: "创建预约失败，请重试" };
  }
}

// ============ 签到 / 状态流转 ============

// 签到转化（设计文档 §3.6）：委托 lib/appointment.ts 的记账逻辑
export async function checkInAppointment(
  args: { appointmentId: string },
  ctx: Ctx
): Promise<AppointmentCheckInResult> {
  return checkInAppointmentLogic(args.appointmentId, ctx.userId!);
}

// 更新预约状态（确认 / 完成 / 取消）
export async function updateAppointmentStatus(
  args: {
    appointmentId: string;
    status: "PENDING" | "CONFIRMED" | "COMPLETED" | "CANCELLED";
  },
  _ctx: Ctx
): Promise<AppointmentActionResult> {
  try {
    await prisma.appointment.update({
      where: { id: args.appointmentId },
      data: { status: args.status },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新状态失败" };
  }
}