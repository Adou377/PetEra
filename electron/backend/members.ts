// 会员业务 handler（迁移自 src/app/(app)/members/actions.ts 服务端函数体）
// 鉴权由 dispatcher 注入的 ctx 承担；输出统一 toSerializable（DateTime→ISO、Decimal→number）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { addBalance } from "@/lib/ledger";
import { deriveLevel } from "@/lib/member-level";
import { availablePoints } from "@/lib/points";
import { toSerializable } from "./serialize";
import type { Ctx } from "../src/ipc";
import type {
  MemberListItem,
  MemberDetail,
  CreateMemberInput,
  UpdateMemberInput,
  MemberActionState,
  CreatePetInput,
  CreatePetResult,
  AddBalanceInput,
  AddBalanceResult,
  VaccineInput,
  DewormInput,
  RecordResult,
} from "@/lib/contract/members";

const createMemberSchema = z.object({
  name: z.string().min(1, "姓名必填").max(30),
  phone: z
    .string()
    .min(5, "手机号格式不正确")
    .max(20)
    .regex(/^[0-9+\-\s]+$/, "手机号格式不正确"),
  wechat: z.string().max(50).optional().nullable(),
  birthday: z.string().optional().nullable(),
  gender: z.enum(["MALE", "FEMALE"]).optional().nullable(),
  remark: z.string().max(200).optional().nullable(),
});

export async function createMember(args: CreateMemberInput, _ctx: Ctx): Promise<MemberActionState> {
  const parsed = createMemberSchema.safeParse(args);
  if (!parsed.success) {
    return {
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const data = parsed.data;

  try {
    const member = await prisma.member.create({
      data: {
        name: data.name,
        phone: data.phone,
        wechat: data.wechat ?? undefined,
        birthday: data.birthday ? new Date(data.birthday) : undefined,
        gender: data.gender ?? undefined,
        remark: data.remark ?? undefined,
      },
    });
    return { memberId: member.id };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return { error: "该手机号已存在，请检查后重试" };
    }
    return { error: "创建会员失败，请重试" };
  }
}

const updateMemberSchema = createMemberSchema.extend({ memberId: z.string().min(1) });

export async function updateMember(args: UpdateMemberInput, _ctx: Ctx): Promise<MemberActionState> {
  const parsed = updateMemberSchema.safeParse(args);
  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const data = parsed.data;

  try {
    await prisma.member.update({
      where: { id: data.memberId },
      data: {
        name: data.name,
        phone: data.phone,
        // 可选项显式写入 null：编辑时清空微信 / 生日 / 性别 / 备注需真正落库
        wechat: data.wechat ?? null,
        birthday: data.birthday ? new Date(data.birthday) : null,
        gender: data.gender ?? null,
        remark: data.remark ?? null,
      },
    });
    return { memberId: data.memberId };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "P2002") return { error: "该手机号已被其他会员使用" };
    if (code === "P2025") return { error: "会员不存在" };
    return { error: "保存会员档案失败，请重试" };
  }
}

export async function listMembers(_args: unknown, _ctx: Ctx): Promise<MemberListItem[]> {
  const members = await prisma.member.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      pets: true,
      pointsBatches: {
        where: { remainingPoints: { gt: 0 } },
        select: { id: true, remainingPoints: true, expiresAt: true },
      },
    },
  });

  // 序列化：Decimal/Date 转纯 JSON，并附加等级与可用积分（原服务端 page.tsx 逻辑前移）
  return members.map((m) => ({
    id: m.id,
    name: m.name,
    phone: m.phone,
    wechat: m.wechat,
    remark: m.remark,
    growthValue: m.growthValue,
    balance: Number(m.balance),
    level: deriveLevel(m.growthValue).key,
    levelLabel: deriveLevel(m.growthValue).label,
    petCount: m.pets.length,
    availablePoints: availablePoints(m.pointsBatches),
    createdAt: m.createdAt.toISOString(),
  }));
}

export async function getMemberDetail(args: { memberId: string }, _ctx: Ctx): Promise<MemberDetail> {
  const row = await prisma.member.findUnique({
    where: { id: args?.memberId },
    include: {
      pets: {
        include: {
          vaccines: { orderBy: { vaccineDate: "desc" } },
          dewormRecords: { orderBy: { dewormDate: "desc" } },
        },
        orderBy: { createdAt: "asc" },
      },
      pointsBatches: {
        orderBy: { expiresAt: "asc" },
      },
      growthLogs: {
        orderBy: { createdAt: "desc" },
      },
      pointsLogs: {
        orderBy: { createdAt: "desc" },
      },
      orders: {
        orderBy: { createdAt: "desc" },
        take: 5,
      },
    },
  });
  if (!row) throw new Error("会员不存在");
  return toSerializable(row) as unknown as MemberDetail;
}

const createPetSchema = z.object({
  memberId: z.string().min(1),
  name: z.string().min(1, "宠物昵称必填").max(30),
  breed: z.string().max(30).optional().nullable(),
  gender: z.enum(["MALE", "FEMALE", "UNKNOWN"]).optional(),
  birthday: z.string().optional().nullable(),
  weight: z.string().optional().nullable(),
  isNeutered: z.boolean().optional(),
  allergies: z.string().max(200).optional().nullable(),
  notes: z.string().max(200).optional().nullable(),
});

export async function createPet(args: CreatePetInput, _ctx: Ctx): Promise<CreatePetResult> {
  const parsed = createPetSchema.safeParse(args);
  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors.name?.[0] ?? "参数错误" };
  }

  const data = parsed.data;

  try {
    const pet = await prisma.pet.create({
      data: {
        memberId: data.memberId,
        name: data.name,
        breed: data.breed ?? undefined,
        gender: data.gender ?? "UNKNOWN",
        birthday: data.birthday ? new Date(data.birthday) : undefined,
        weight: data.weight ? parseFloat(data.weight) : undefined,
        isNeutered: data.isNeutered ?? false,
        allergies: data.allergies ?? undefined,
        notes: data.notes ?? undefined,
      },
    });
    return { petId: pet.id };
  } catch {
    return { error: "添加宠物失败，请重试" };
  }
}

// ============ 储值（设计文档 §2.3 路径A：储值 1:1 计成长值，不送积分） ============

const addBalanceSchema = z.object({
  memberId: z.string().min(1),
  amountCents: z.number().int().positive("储值金额必须大于 0"),
  remark: z.string().max(100).optional(),
});

export async function addBalanceAction(args: AddBalanceInput, ctx: Ctx): Promise<AddBalanceResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  // 仅老板可操作储值（信道注册时以 role: BOSS 拦截，此处兜底）

  const parsed = addBalanceSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  try {
    const result = await addBalance({
      memberId: parsed.data.memberId,
      staffId: ctx.userId,
      amountCents: parsed.data.amountCents,
      remark: parsed.data.remark,
    });
    return {
      ok: true,
      newBalance: result.newBalance,
      newGrowth: result.newGrowth,
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "储值失败" };
  }
}

// ============ 疫苗/驱虫记录（迭代 P1-A） ============
// 删除一律带 petId 用条件 deleteMany，防止跨宠物误删。
// 新增/编辑均为普通写操作，registerChannel 不设角色限制（所有登录员工可维护健康记录）。

const vaccineSchema = z.object({
  petId: z.string().min(1),
  id: z.string().optional(),
  name: z.string().min(1, "疫苗名称必填").max(30),
  vaccineDate: z.string().min(1, "接种日期必填"),
  nextDueDate: z.string().optional().nullable(),
  vetName: z.string().max(30).optional().nullable(),
  notes: z.string().max(200).optional().nullable(),
});

export async function addVaccine(args: VaccineInput, _ctx: Ctx): Promise<RecordResult> {
  const parsed = vaccineSchema.safeParse(args);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const d = parsed.data;
  try {
    const pet = await prisma.pet.findUnique({ where: { id: d.petId }, select: { id: true } });
    if (!pet) return { error: "宠物不存在" };
    const rec = await prisma.petVaccine.create({
      data: {
        petId: d.petId,
        name: d.name,
        vaccineDate: new Date(d.vaccineDate),
        nextDueDate: d.nextDueDate ? new Date(d.nextDueDate) : null,
        vetName: d.vetName || null,
        notes: d.notes || null,
      },
    });
    return { id: rec.id };
  } catch (e) {
    return { error: (e as Error).message || "添加疫苗记录失败" };
  }
}

export async function updateVaccine(args: VaccineInput, _ctx: Ctx): Promise<RecordResult> {
  const parsed = vaccineSchema.safeParse(args);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "参数错误" };
  const d = parsed.data;
  if (!d.id) return { error: "缺少记录 ID" };
  try {
    const rec = await prisma.petVaccine.updateMany({
      where: { id: d.id, petId: d.petId },
      data: {
        name: d.name,
        vaccineDate: new Date(d.vaccineDate),
        nextDueDate: d.nextDueDate ? new Date(d.nextDueDate) : null,
        vetName: d.vetName || null,
        notes: d.notes || null,
      },
    });
    if (rec.count === 0) return { error: "记录不存在或不属于该宠物" };
    return { id: d.id };
  } catch (e) {
    return { error: (e as Error).message || "更新疫苗记录失败" };
  }
}

const deleteSchema = z.object({ petId: z.string().min(1), id: z.string().min(1) });

export async function deleteVaccine(args: { petId: string; id: string }, _ctx: Ctx): Promise<RecordResult> {
  const parsed = deleteSchema.safeParse(args);
  if (!parsed.success) return { error: "参数错误" };
  try {
    const rec = await prisma.petVaccine.deleteMany({
      where: { id: parsed.data.id, petId: parsed.data.petId },
    });
    if (rec.count === 0) return { error: "记录不存在或不属于该宠物" };
    return { id: parsed.data.id };
  } catch (e) {
    return { error: (e as Error).message || "删除疫苗记录失败" };
  }
}

const dewormSchema = z.object({
  petId: z.string().min(1),
  id: z.string().optional(),
  name: z.string().min(1, "驱虫药名必填").max(30),
  dewormDate: z.string().min(1, "驱虫日期必填"),
  nextDueDate: z.string().optional().nullable(),
  vetName: z.string().max(30).optional().nullable(),
  notes: z.string().max(200).optional().nullable(),
});

export async function addDeworm(args: DewormInput, _ctx: Ctx): Promise<RecordResult> {
  const parsed = dewormSchema.safeParse(args);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const d = parsed.data;
  try {
    const pet = await prisma.pet.findUnique({ where: { id: d.petId }, select: { id: true } });
    if (!pet) return { error: "宠物不存在" };
    const rec = await prisma.dewormRecord.create({
      data: {
        petId: d.petId,
        name: d.name,
        dewormDate: new Date(d.dewormDate),
        nextDueDate: d.nextDueDate ? new Date(d.nextDueDate) : null,
        vetName: d.vetName || null,
        notes: d.notes || null,
      },
    });
    return { id: rec.id };
  } catch (e) {
    return { error: (e as Error).message || "添加驱虫记录失败" };
  }
}

export async function updateDeworm(args: DewormInput, _ctx: Ctx): Promise<RecordResult> {
  const parsed = dewormSchema.safeParse(args);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "参数错误" };
  const d = parsed.data;
  if (!d.id) return { error: "缺少记录 ID" };
  try {
    const rec = await prisma.dewormRecord.updateMany({
      where: { id: d.id, petId: d.petId },
      data: {
        name: d.name,
        dewormDate: new Date(d.dewormDate),
        nextDueDate: d.nextDueDate ? new Date(d.nextDueDate) : null,
        vetName: d.vetName || null,
        notes: d.notes || null,
      },
    });
    if (rec.count === 0) return { error: "记录不存在或不属于该宠物" };
    return { id: d.id };
  } catch (e) {
    return { error: (e as Error).message || "更新驱虫记录失败" };
  }
}

export async function deleteDeworm(args: { petId: string; id: string }, _ctx: Ctx): Promise<RecordResult> {
  const parsed = deleteSchema.safeParse(args);
  if (!parsed.success) return { error: "参数错误" };
  try {
    const rec = await prisma.dewormRecord.deleteMany({
      where: { id: parsed.data.id, petId: parsed.data.petId },
    });
    if (rec.count === 0) return { error: "记录不存在或不属于该宠物" };
    return { id: parsed.data.id };
  } catch (e) {
    return { error: (e as Error).message || "删除驱虫记录失败" };
  }
}