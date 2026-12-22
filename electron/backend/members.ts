// 会员业务 handler（迁移自 src/app/(app)/members/actions.ts 服务端函数体）
// 鉴权由 dispatcher 注入的 ctx 承担；输出统一 toSerializable（DateTime→ISO、Decimal→number）。
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  addBalance,
  previewRefundMemberCard,
  refundMemberCard,
  resolveMemberBenefit,
} from "@/lib/ledger";
import { getLevelByKey, levelRank, nextLevelInfo, resolveLevels } from "@/lib/member-level";
import {
  FALLBACK_LEVEL_VISUAL,
  resolveLevelVisuals,
} from "@/lib/member-level-visual";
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
  CardRefundPreviewResult,
  RefundCardInput,
  RefundCardResult,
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
  const [members, settings] = await Promise.all([
    prisma.member.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        pets: true,
      },
    }),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);

  // 序列化：Decimal/Date 转纯 JSON，并附加等级与权益状态
  const levels = resolveLevels(settings?.memberLevelConfig);
  // 等级视觉（金属族 / 工艺 / 插值）只在这里派生一次，渲染层只消费
  const visuals = resolveLevelVisuals(levels);
  const levelTotal = levels.length;
  return members.map((m) => {
    const benefit = resolveMemberBenefit(m, settings);
    const level = getLevelByKey(m.memberLevel, levels);
    const visual = visuals.get(level.key) ?? FALLBACK_LEVEL_VISUAL;
    return {
      id: m.id,
      name: m.name,
      phone: m.phone,
      wechat: m.wechat,
      remark: m.remark,
      memberLevel: m.memberLevel,
      levelLabel: level.label,
      levelRank: levelRank(m.memberLevel, levels),
      levelTotal,
      levelFamily: visual.family,
      levelCraft: visual.craft,
      levelMix: visual.mix,
      memberExpiresAt: m.memberExpiresAt ? m.memberExpiresAt.toISOString() : null,
      benefitStatus: benefit.status,
      benefitReason: benefit.reason,
      balance: Number(m.balance),
      giftBalance: Number(m.giftBalance),
      accumulatedDiscount: Number(m.accumulatedDiscount),
      petCount: m.pets.length,
      // 宠物名称列表：列表页展示宠物信息与按宠物名搜索
      petNames: m.pets.map((p) => p.name),
      createdAt: m.createdAt.toISOString(),
    };
  });
}

export async function getMemberDetail(args: { memberId: string }, _ctx: Ctx): Promise<MemberDetail> {
  const [row, settings] = await Promise.all([
    prisma.member.findUnique({
      where: { id: args?.memberId },
      include: {
        pets: {
          include: {
            vaccines: { orderBy: { vaccineDate: "desc" } },
            dewormRecords: { orderBy: { dewormDate: "desc" } },
          },
          orderBy: { createdAt: "asc" },
        },
        balanceLogs: {
          orderBy: { createdAt: "desc" },
        },
        coupons: {
          orderBy: { issuedAt: "desc" },
          take: 100,
          include: {
            template: { select: { name: true, type: true, threshold: true, value: true } },
          },
        },
        orders: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    }),
    prisma.storeSettings.findUnique({ where: { id: 1 } }),
  ]);
  if (!row) throw new Error("会员不存在");
  const benefit = resolveMemberBenefit(row, settings);
  const levels = resolveLevels(settings?.memberLevelConfig);
  const level = getLevelByKey(row.memberLevel, levels);
  const { nextLevel } = nextLevelInfo(row.memberLevel, levels);
  // 等级视觉（金属族 / 工艺 / 插值）只在这里派生一次，渲染层只消费
  const visuals = resolveLevelVisuals(levels);
  const visual = visuals.get(level.key) ?? FALLBACK_LEVEL_VISUAL;
  // 不返回技术字段，只透出契约所需数据
  const {
    memberLevel,
    memberExpiresAt,
    lastRechargeAt,
    balance,
    giftBalance,
    accumulatedDiscount,
    coupons,
    ...rest
  } = row;
  return {
    ...toSerializable(rest),
    coupons: coupons.map((c) => ({
      id: c.id,
      code: c.code,
      templateName: c.template.name,
      type: c.template.type,
      threshold: Number(c.template.threshold),
      value: Number(c.template.value),
      status: c.status,
      expiresAt: c.expiresAt,
      usedAt: c.usedAt,
    })),
    memberLevel,
    levelLabel: level.label,
    levelRank: levelRank(row.memberLevel, levels),
    levelTotal: levels.length,
    levelFamily: visual.family,
    levelCraft: visual.craft,
    levelMix: visual.mix,
    level: {
      key: level.key,
      label: level.label,
      rechargeThreshold: level.rechargeThreshold,
      renewThreshold: level.renewThreshold,
      serviceDiscount: level.serviceDiscount,
      productDiscount: level.productDiscount,
      boardingDiscount: level.boardingDiscount,
    },
    nextLevel: nextLevel
      ? {
          key: nextLevel.key,
          label: nextLevel.label,
          rechargeThreshold: nextLevel.rechargeThreshold,
          renewThreshold: nextLevel.renewThreshold,
          serviceDiscount: nextLevel.serviceDiscount,
          productDiscount: nextLevel.productDiscount,
          boardingDiscount: nextLevel.boardingDiscount,
        }
      : null,
    renewRequireLevelThreshold: settings?.renewRequireLevelThreshold ?? false,
    memberExpiresAt,
    lastRechargeAt,
    balance: Number(balance),
    giftBalance: Number(giftBalance),
    accumulatedDiscount: Number(accumulatedDiscount),
    benefitStatus: benefit.status,
    benefitReason: benefit.reason,
  } as unknown as MemberDetail;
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

// ============ 储值（储值即会员：按单笔本金评级 / 顺延到期日） ============

const addBalanceSchema = z.object({
  memberId: z.string().min(1),
  amountCents: z.number().int().positive("储值金额必须大于 0"),
  giftCents: z.number().int().nonnegative().optional(),
  remark: z.string().max(100).optional(),
});

export async function addBalanceAction(args: AddBalanceInput, ctx: Ctx): Promise<AddBalanceResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };

  const parsed = addBalanceSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }

  try {
    const result = await addBalance({
      memberId: parsed.data.memberId,
      // 老板本人不建员工档案，资产流水不关联员工
      staffId: null,
      amountCents: parsed.data.amountCents,
      giftCents: parsed.data.giftCents,
      remark: parsed.data.remark,
    });
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "储值失败" };
  }
}

// ============ 退卡 ============

const refundCardSchema = z.object({
  memberId: z.string().min(1),
  refundMethod: z.enum(["CASH", "WECHAT", "ALIPAY"]),
  remark: z.string().max(200).optional(),
});

export async function previewRefundCard(
  args: { memberId: string },
  ctx: Ctx
): Promise<CardRefundPreviewResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  if (!args?.memberId) return { ok: false, error: "缺少会员 ID" };
  try {
    const data = await previewRefundMemberCard(args.memberId);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "退卡预览失败" };
  }
}

export async function refundCard(
  args: RefundCardInput,
  ctx: Ctx
): Promise<RefundCardResult> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const parsed = refundCardSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  try {
    const result = await refundMemberCard({
      memberId: parsed.data.memberId,
      refundMethod: parsed.data.refundMethod,
      staffId: null,
      remark: parsed.data.remark,
    });
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: (e as Error).message || "退卡失败" };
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