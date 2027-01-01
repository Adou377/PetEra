// 预约业务 handler（迁移自 src/app/(app)/appointments/actions.ts 服务端函数体）
//
// 关于 staffId：签到生成待结算单时，销售员取**预约上指定的员工**（`appt.staffId`），
//   而不是签到操作人 —— 预约本来就约了人，服务归属应该跟着预约走。
//   （早期注释写的是「改用 ctx.userId」，与实现不符，已更正。）
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkInAppointmentLogic } from "@/lib/appointment";
import { queryMemberDirectory } from "./member-lookup";
import { localDayIndex } from "@/lib/appointment-conflict";
import type { AppointmentStatus } from "@/generated/prisma/client";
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
    prisma.staff.findMany({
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
  // 统一复用会员查档唯一实现（姓名 → 宠物名 → 手机号 → 微信号）
  const rows = await queryMemberDirectory(args?.query ?? "");
  return rows.map((m) => ({
    id: m.id,
    name: m.name,
    phone: m.phone,
    pets: m.pets.map((p) => ({ id: p.id, name: p.name })),
  }));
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

/** 占用预约的状态：这些状态说明时段仍被占着（已取消 / 已完成不占）。 */
const OCCUPYING_STATUSES: AppointmentStatus[] = [
  "PENDING",
  "CONFIRMED",
  "CHECKED_IN",
];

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
    // ---- 前置校验：归属与档期冲突 ----
    // 前端表单已经约束了大部分情况（宠物来自所选会员、笼位只列空闲的），
    // 但那是「当前时刻的快照」：并发建单、列表缓存过期、或直接调 IPC 都能绕过。
    // 落库前必须再校验一次，否则会出现「A 会员的预约挂着 B 的宠物」这类脏数据。

    // ① 预约类型对应的必填项与有效性（与前端表单约束对齐，防绕过）
    if (data.kind === "SERVICE") {
      if (!data.serviceId) return { ok: false, error: "请选择服务项目" };
      const service = await prisma.service.findUnique({
        where: { id: data.serviceId },
        select: { id: true, name: true, status: true },
      });
      if (!service) return { ok: false, error: "服务项目不存在" };
      if (service.status !== "ON_SALE") {
        return { ok: false, error: `服务项目已下架：${service.name}` };
      }
    }
    if (data.kind === "BOARDING" && !data.cageId) {
      return { ok: false, error: "请选择空闲笼位" };
    }

    // ② 宠物必须属于所选会员
    if (data.petId) {
      const pet = await prisma.pet.findUnique({
        where: { id: data.petId },
        select: { id: true, memberId: true },
      });
      if (!pet) return { ok: false, error: "宠物不存在" };
      if (data.memberId && pet.memberId !== data.memberId) {
        return { ok: false, error: "该宠物不属于所选会员" };
      }
      if (!data.memberId) {
        // 选了宠物就必须有归属会员，否则预约挂不到任何会员名下
        return { ok: false, error: "选择宠物时必须指定所属会员" };
      }
    }
    if (data.memberId) {
      const member = await prisma.member.findUnique({
        where: { id: data.memberId },
        select: { id: true },
      });
      if (!member) return { ok: false, error: "会员不存在" };
    }

    // ② 员工 / 笼位在同一时段不可重复占用
    const conflictWhere = {
      startAt: { lt: endAt },
      endAt: { gt: startAt },
      status: { in: OCCUPYING_STATUSES },
    } as const;

    if (data.staffId) {
      const staff = await prisma.staff.findUnique({
        where: { id: data.staffId },
        select: { id: true, name: true, active: true },
      });
      if (!staff) return { ok: false, error: "员工不存在" };
      if (!staff.active) {
        return { ok: false, error: `员工「${staff.name}」已停用，不能被指派` };
      }
      const staffConflict = await prisma.appointment.findFirst({
        where: { ...conflictWhere, staffId: data.staffId },
        select: { id: true, startAt: true, endAt: true },
      });
      if (staffConflict) {
        return {
          ok: false,
          error: `员工「${staff.name}」在该时段已有预约，请调整时间或改选其他员工`,
        };
      }
    }

    if (data.cageId) {
      const cage = await prisma.cage.findUnique({
        where: { id: data.cageId },
        select: { id: true, code: true, status: true },
      });
      if (!cage) return { ok: false, error: "笼位不存在" };
      if (cage.status !== "FREE") {
        return {
          ok: false,
          error:
            cage.status === "MAINTENANCE"
              ? `笼位「${cage.code}」维修中，请改选其他空闲笼位`
              : `笼位「${cage.code}」当前非空闲状态，请改选其他空闲笼位`,
        };
      }
      const cageConflict = await prisma.appointment.findFirst({
        where: { ...conflictWhere, cageId: data.cageId },
        select: { id: true },
      });
      if (cageConflict) {
        return {
          ok: false,
          error: `笼位「${cage.code}」在该时段已被预约，请调整时间或改选其他笼位`,
        };
      }
      // 笼位也可能已被**实际入住**占用（Boarding），预约时段与在住期重叠同样冲突。
      //   入住期按**本地自然日**比较（当天入住当天离店算占用 1 天），与 boardingDays 计费口径一致。
      //   注意：不能拿 UTC 瞬时值直接和本地零点比 —— 必须两边都归一到本地自然日再比，
      //   否则跨时区时会漏判（入住 10:00 会被算成「还没到入住日」）。
      const apptStartDay = localDayIndex(startAt);
      const apptEndDay = localDayIndex(endAt);
      const stays = await prisma.boarding.findMany({
        where: { cageId: data.cageId, status: "CHECKED_IN" },
        select: { checkInAt: true, expectedCheckOutAt: true, actualCheckOutAt: true },
      });
      const occupied = stays.some((b) => {
        const stayStartDay = localDayIndex(b.checkInAt);
        // 实际离店优先；未离店则按预计离店算（还在住）
        const stayEndDay = localDayIndex(b.actualCheckOutAt ?? b.expectedCheckOutAt);
        return stayStartDay <= apptEndDay && apptStartDay <= stayEndDay;
      });
      if (occupied) {
        return {
          ok: false,
          error: `笼位「${cage.code}」在该时段已有宠物入住，请调整时间或改选其他笼位`,
        };
      }
    }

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
  _ctx: Ctx
): Promise<AppointmentCheckInResult> {
  return checkInAppointmentLogic(args.appointmentId);
}

// ============ 状态机 ============
//
// 预约状态不能自由跃迁：历史上 updateAppointmentStatus 直接把 args.status 落库，
// 任何字符串都能写进 enum 字段；且已取消 / 已完成的预约能被改回 PENDING（复活）。
// 非法状态落库后，所有 where: { status: "..." } 的查询会静默漏掉这些记录 ——
// 预约从看板消失，且全程无报错。
//
// 规则：
//   · 终态（CANCELLED / COMPLETED）不可再改
//   · CHECKED_IN 只能由签到产生，不能从通用状态接口设置
//   · CHECKED_IN → CANCELLED 仅在未生成待结算单时允许（否则单子会变成孤儿）

type ApptStatus = "PENDING" | "CONFIRMED" | "CHECKED_IN" | "CANCELLED" | "COMPLETED";

const STATUS_LABEL: Record<ApptStatus, string> = {
  PENDING: "待确认",
  CONFIRMED: "已确认",
  CHECKED_IN: "已签到",
  CANCELLED: "已取消",
  COMPLETED: "已完成",
};

/** 允许的状态跃迁（含原地不动，视为幂等） */
const ALLOWED_TRANSITIONS: Record<ApptStatus, ApptStatus[]> = {
  PENDING: ["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED"],
  CONFIRMED: ["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED"],
  CHECKED_IN: ["CHECKED_IN", "COMPLETED", "CANCELLED"],
  CANCELLED: ["CANCELLED"],
  COMPLETED: ["COMPLETED"],
};

function transitionError(from: ApptStatus, to: ApptStatus): string {
  if (from === "CANCELLED") return "该预约已取消，不能再修改";
  if (from === "COMPLETED") return "该预约已完成，不能再修改";
  if (from === "CHECKED_IN") {
    return `已签到的预约不能改为「${STATUS_LABEL[to]}」`;
  }
  return `不能从「${STATUS_LABEL[from]}」改为「${STATUS_LABEL[to]}」`;
}

// 更新预约状态（确认 / 完成 / 取消共用）
const appointmentStatusSchema = z.object({
  appointmentId: z.string().min(1, "预约不存在"),
  // 不含 CHECKED_IN：签到态只能由 checkInAppointment 产生
  status: z.enum(["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED"]),
});

export async function updateAppointmentStatus(
  args: {
    appointmentId: string;
    status: "PENDING" | "CONFIRMED" | "COMPLETED" | "CANCELLED";
  },
  _ctx: Ctx
): Promise<AppointmentActionResult> {
  const parsed = appointmentStatusSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const { appointmentId, status } = parsed.data;
  try {
    const appt = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: { id: true, status: true, orderId: true },
    });
    if (!appt) return { ok: false, error: "预约不存在" };
    const from = appt.status as ApptStatus;
    const allowed = ALLOWED_TRANSITIONS[from] ?? [];
    if (!allowed.includes(status)) {
      return { ok: false, error: transitionError(from, status) };
    }
    // 已签到并生成待结算单的预约不能取消：否则那单会变成没有来源的孤儿
    if (from === "CHECKED_IN" && status === "CANCELLED" && appt.orderId) {
      return {
        ok: false,
        error: "该预约已签到并生成待结算单，请先在收银台处理该单",
      };
    }
    await prisma.appointment.update({
      where: { id: appointmentId },
      data: { status },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新状态失败" };
  }
}

// 取消预约：独立信道，只允许置 CANCELLED（与通用改状态不是一回事）
export async function cancelAppointment(
  args: { appointmentId: string },
  _ctx: Ctx
): Promise<AppointmentActionResult> {
  return updateAppointmentStatus(
    { appointmentId: args?.appointmentId ?? "", status: "CANCELLED" },
    _ctx
  );
}