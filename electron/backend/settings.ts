// 系统设置业务 handler（迁移自 src/app/(app)/settings/actions.ts 服务端函数体）
// requireRole("BOSS") 由 dispatcher 的 role 选项拦截替代（channel 注册时 role: BOSS）。
import { z } from "zod";
import bcrypt from "bcryptjs";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { Ctx } from "../src/ipc";
import type {
  SettingsData,
  StoreInfoInput,
  UpdateBillingInput,
  UpdatePrefsInput,
  UpdateMemberRulesInput,
  StaffView,
  CreateStaffInput,
  ToggleStaffInput,
  ActionResult,
  StaffPermissionsView,
  SetStaffPermissionsInput,
  AuditLogView,
  AuditLogFilter,
  AuditLogListResult,
} from "@/lib/contract/settings";
import { PERMISSION_DEFS } from "@/lib/contract/settings";
import {
  getLevelByKey,
  resolveLevels,
  toLevelConfigs,
} from "@/lib/member-level";
import { isValidAccount, placeholderEmail } from "@/lib/account";

// ============ 门店信息 / 计费规则 ============

export async function getSettings(_args: unknown, _ctx: Ctx): Promise<SettingsData> {
  const s = await prisma.storeSettings.findUnique({ where: { id: 1 } });
  return {
    store: {
      storeName: s?.storeName ?? "",
      phone: s?.phone ?? null,
      businessHours: s?.businessHours ?? null,
    },
    billing: {
      boardingDefaultDeposit: Number(s?.boardingDefaultDeposit ?? 0),
    },
    prefs: {
      reminderEnabled: s?.reminderEnabled ?? true,
      allowManualDiscount: s?.allowManualDiscount ?? false,
    },
    member: {
      memberValidMonths: s?.memberValidMonths ?? 12,
      suspendBenefitOnZeroBalance: s?.suspendBenefitOnZeroBalance ?? true,
      requireFullBalancePay: s?.requireFullBalancePay ?? false,
      renewRequireLevelThreshold: s?.renewRequireLevelThreshold ?? false,
      memberExpiryReminderDays: s?.memberExpiryReminderDays ?? 30,
      refundPrincipalOnly: s?.refundPrincipalOnly ?? true,
      refundDeductUsedDiscount: s?.refundDeductUsedDiscount ?? false,
      refundFeeRate: Number(s?.refundFeeRate ?? 0),
      levels: toLevelConfigs(resolveLevels(s?.memberLevelConfig)),
    },
  };
}

const storeSchema = z.object({
  storeName: z.string().min(1, "门店名称必填").max(50),
  phone: z.string().max(30).optional().nullable(),
  businessHours: z.string().max(50).optional().nullable(),
});

export async function updateStoreInfo(args: StoreInfoInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = storeSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  await prisma.storeSettings.upsert({
    where: { id: 1 },
    update: {
      storeName: parsed.data.storeName,
      phone: parsed.data.phone ?? undefined,
      businessHours: parsed.data.businessHours ?? undefined,
    },
    create: {
      id: 1,
      storeName: parsed.data.storeName,
      phone: parsed.data.phone ?? undefined,
      businessHours: parsed.data.businessHours ?? undefined,
    },
  });
  return { ok: true };
}

const billingSchema = z.object({
  boardingDefaultDeposit: z.number().min(0).max(100000),
});

export async function updateBillingRules(args: UpdateBillingInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = billingSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  await prisma.storeSettings.upsert({
    where: { id: 1 },
    update: {
      boardingDefaultDeposit: parsed.data.boardingDefaultDeposit,
    },
    create: {
      id: 1,
      storeName: "宠物店",
      boardingDefaultDeposit: parsed.data.boardingDefaultDeposit,
    },
  });
  return { ok: true };
}

// ============ 运营偏好（智能提醒总开关等） ============

const prefsSchema = z.object({
  reminderEnabled: z.boolean().optional(),
  allowManualDiscount: z.boolean().optional(),
});

export async function updatePrefs(
  args: UpdatePrefsInput,
  _ctx: Ctx
): Promise<ActionResult> {
  const parsed = prefsSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const data: { reminderEnabled?: boolean; allowManualDiscount?: boolean } = {};
  if (parsed.data.reminderEnabled !== undefined)
    data.reminderEnabled = parsed.data.reminderEnabled;
  if (parsed.data.allowManualDiscount !== undefined)
    data.allowManualDiscount = parsed.data.allowManualDiscount;
  if (Object.keys(data).length === 0)
    return { ok: false, error: "没有需要更新的偏好" };
  await prisma.storeSettings.upsert({
    where: { id: 1 },
    update: data,
    create: {
      id: 1,
      storeName: "宠物店",
      ...data,
    },
  });
  return { ok: true };
}

// ============ 会员体系规则（储值即会员） ============

const levelConfigSchema = z.object({
  // key 由前端创建时生成，创建后不可修改；兼容历史 NORMAL/SILVER/GOLD/DIAMOND
  key: z
    .string()
    .trim()
    .min(1, "等级标识必填")
    .max(40, "等级标识最长 40 字符")
    .regex(/^[A-Za-z0-9_-]+$/, "等级标识只能包含字母、数字、下划线或短横线"),
  label: z.string().trim().min(1, "等级名称必填").max(20, "等级名称最长 20 字"),
  // 金额统一为分（整数）
  rechargeThreshold: z.number().int("充值门槛需为整数（分）").min(0).max(1000000000),
  renewThreshold: z.number().int("保级门槛需为整数（分）").min(0).max(1000000000),
  serviceDiscount: z.number().gt(0, "服务折扣率需大于 0").max(1, "折扣率不能大于 1"),
  productDiscount: z.number().gt(0, "商品折扣率需大于 0").max(1, "折扣率不能大于 1"),
  boardingDiscount: z.number().gt(0, "寄养折扣率需大于 0").max(1, "折扣率不能大于 1"),
});

// 等级数量不限（至少 1 个），按充值门槛升序严格递增；key / 名称不可重复
const levelsSchema = z
  .array(levelConfigSchema)
  .min(1, "至少保留 1 个会员等级")
  .max(50, "会员等级最多 50 个")
  .superRefine((arr, ctx) => {
    const keys = arr.map((level) => level.key);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: "custom", message: "等级标识不能重复" });
    }
    const labels = arr.map((level) => level.label.trim());
    if (new Set(labels).size !== labels.length) {
      ctx.addIssue({ code: "custom", message: "会员等级名称不能重复" });
    }

    const ordered = [...arr].sort(
      (a, b) => a.rechargeThreshold - b.rechargeThreshold
    );
    for (let i = 0; i < ordered.length; i++) {
      const current = ordered[i]!;
      if (i === 0 && current.rechargeThreshold !== 0) {
        ctx.addIssue({
          code: "custom",
          path: [arr.indexOf(current), "rechargeThreshold"],
          message: "基础等级的充值门槛必须为 0",
        });
      }
      if (i > 0) {
        const prev = ordered[i - 1]!;
        if (current.rechargeThreshold <= prev.rechargeThreshold) {
          ctx.addIssue({
            code: "custom",
            path: [arr.indexOf(current), "rechargeThreshold"],
            message: `${current.label} 的充值门槛必须高于 ${prev.label}`,
          });
        }
      }
    }
  });

const memberRulesSchema = z.object({
  memberValidMonths: z.number().int().min(1).max(60).optional(),
  suspendBenefitOnZeroBalance: z.boolean().optional(),
  requireFullBalancePay: z.boolean().optional(),
  renewRequireLevelThreshold: z.boolean().optional(),
  memberExpiryReminderDays: z.number().int().min(1).max(180).optional(),
  refundPrincipalOnly: z.boolean().optional(),
  refundDeductUsedDiscount: z.boolean().optional(),
  refundFeeRate: z.number().min(0).max(0.2).optional(),
  levels: levelsSchema.optional(),
});

export async function updateMemberRules(
  args: UpdateMemberRulesInput,
  _ctx: Ctx
): Promise<ActionResult> {
  const parsed = memberRulesSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  const { levels, ...rules } = parsed.data;
  const data: Prisma.StoreSettingsUpdateInput = {};
  if (rules.memberValidMonths !== undefined) data.memberValidMonths = rules.memberValidMonths;
  if (rules.suspendBenefitOnZeroBalance !== undefined)
    data.suspendBenefitOnZeroBalance = rules.suspendBenefitOnZeroBalance;
  if (rules.requireFullBalancePay !== undefined)
    data.requireFullBalancePay = rules.requireFullBalancePay;
  if (rules.renewRequireLevelThreshold !== undefined)
    data.renewRequireLevelThreshold = rules.renewRequireLevelThreshold;
  if (rules.memberExpiryReminderDays !== undefined)
    data.memberExpiryReminderDays = rules.memberExpiryReminderDays;
  if (rules.refundPrincipalOnly !== undefined)
    data.refundPrincipalOnly = rules.refundPrincipalOnly;
  if (rules.refundDeductUsedDiscount !== undefined)
    data.refundDeductUsedDiscount = rules.refundDeductUsedDiscount;
  if (rules.refundFeeRate !== undefined) data.refundFeeRate = rules.refundFeeRate;
  if (levels) {
    // 删除仍被会员占用的等级：阻止保存并提示占用人数，避免产生悬空等级
    const existing = await prisma.storeSettings.findUnique({ where: { id: 1 } });
    const existingLevels = resolveLevels(existing?.memberLevelConfig);
    const removed = existingLevels.filter(
      (level) => !levels.some((next) => next.key === level.key)
    );
    if (removed.length > 0) {
      const counts = await prisma.member.groupBy({
        by: ["memberLevel"],
        where: { memberLevel: { in: removed.map((level) => level.key) } },
        _count: { _all: true },
      });
      const occupied = counts.filter((row) => row._count._all > 0);
      if (occupied.length > 0) {
        const detail = occupied
          .map(
            (row) =>
              `${getLevelByKey(row.memberLevel, existingLevels).label} ${row._count._all} 人`
          )
          .join("、");
        return {
          ok: false,
          error: `以下等级仍有会员占用，无法删除：${detail}。请先将这些会员迁移到其他等级后再删除`,
        };
      }
    }
    // 按充值门槛升序落库，读取端 resolveLevels 会再次排序与兜底
    data.memberLevelConfig = [...levels].sort(
      (a, b) => a.rechargeThreshold - b.rechargeThreshold
    );
  }
  if (Object.keys(data).length === 0) {
    return { ok: false, error: "没有需要更新的会员规则" };
  }
  await prisma.storeSettings.upsert({
    where: { id: 1 },
    update: data,
    create: {
      id: 1,
      storeName: "宠物店",
      ...data,
    } as Prisma.StoreSettingsCreateInput,
  });
  return { ok: true };
}

// ============ 员工账号 ============

export async function listStaff(_args: unknown, _ctx: Ctx): Promise<StaffView[]> {
  const users = await prisma.user.findMany({
    orderBy: [{ role: "asc" }, { name: "asc" }],
    select: { id: true, name: true, username: true, phone: true, role: true, active: true },
  });
  return users.map((u) => ({
    id: u.id,
    name: u.name,
    username: u.username,
    phone: u.phone,
    role: u.role,
    active: u.active,
  }));
}

const createStaffSchema = z.object({
  name: z.string().min(1, "姓名必填").max(30),
  username: z
    .string()
    .min(3, "账号至少 3 位")
    .max(64, "账号最长 64 位"),
  phone: z.string().max(30).optional().nullable(),
  password: z.string().min(6, "密码至少 6 位").max(100),
  role: z.enum(["BOSS", "STAFF"]),
});

export async function createStaff(args: CreateStaffInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = createStaffSchema.safeParse(args);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  }
  // 注册制：老板账号仅首次安装注册创建，设置内不允许再建第二个老板
  if (parsed.data.role === "BOSS") {
    return { ok: false, error: "老板账号仅首次注册创建，店员请使用手机号/邮箱账号" };
  }
  if (!isValidAccount(parsed.data.username)) {
    return { ok: false, error: "账号需为手机号（11 位）或邮箱" };
  }
  try {
    const user = await prisma.user.create({
      data: {
        name: parsed.data.name,
        // email 字段保留以兼容 better-auth 核心；用唯一占位，账号实际用手机号/邮箱登录
        email: placeholderEmail(parsed.data.username),
        emailVerified: true,
        username: parsed.data.username,
        role: parsed.data.role,
        phone: parsed.data.phone ?? undefined,
        active: true,
      },
    });
    await prisma.account.create({
      data: {
        userId: user.id,
        providerId: "credential",
        accountId: user.id,
        password: await bcrypt.hash(parsed.data.password, 10),
      },
    });
    return { ok: true };
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "该账号已存在" };
    }
    return { ok: false, error: "创建员工失败，请重试" };
  }
}

export async function toggleStaffActive(args: ToggleStaffInput, _ctx: Ctx): Promise<ActionResult> {
  try {
    await prisma.user.update({
      where: { id: args.id },
      data: { active: args.active },
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "更新员工状态失败" };
  }
}

// ============ P1-E：员工细粒度权限 ============

export async function getStaffPermissions(args: { userId?: string }, _ctx: Ctx): Promise<StaffPermissionsView[]> {
  const where = args?.userId ? { userId: args.userId } : {};
  const rows = await prisma.userPermission.findMany({
    where,
    orderBy: { userId: "asc" },
    select: { userId: true, permissionKey: true },
  });
  const map = new Map<string, string[]>();
  for (const r of rows) {
    const list = map.get(r.userId) ?? [];
    list.push(r.permissionKey);
    map.set(r.userId, list);
  }
  return [...map.entries()].map(([userId, permissions]) => ({ userId, permissions }));
}

export async function setStaffPermissions(args: SetStaffPermissionsInput, _ctx: Ctx): Promise<ActionResult> {
  const parsed = z
    .object({
      userId: z.string().min(1),
      permissions: z.array(z.string()).max(20),
    })
    .safeParse(args);
  if (!parsed.success) return { ok: false, error: "参数错误" };

  const validKeys = new Set(PERMISSION_DEFS.map((p) => p.key));
  const permissions = [...new Set(parsed.data.permissions)].filter((k) => validKeys.has(k));

  try {
    await prisma.$transaction(async (tx) => {
      // 清空并重建（简单可靠）
      await tx.userPermission.deleteMany({ where: { userId: parsed.data.userId } });
      if (permissions.length > 0) {
        await tx.userPermission.createMany({
          data: permissions.map((permissionKey) => ({ userId: parsed.data.userId, permissionKey })),
        });
      }
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "保存权限失败" };
  }
}

// ============ P1-E：审计日志查询（只读分页） ============

const ACTION_LABELS: Record<string, string> = {
  "auth:signIn": "登录",
  "auth:signOut": "登出",
  "member:create": "新建会员",
  "member:update": "编辑会员",
  "member:addBalance": "会员储值",
  "member:refundCard": "会员退卡",
  "member:createPet": "新建宠物",
  "member:addVaccine": "新增疫苗记录",
  "member:updateVaccine": "编辑疫苗记录",
  "member:deleteVaccine": "删除疫苗记录",
  "member:addDeworm": "新增驱虫记录",
  "member:updateDeworm": "编辑驱虫记录",
  "member:deleteDeworm": "删除驱虫记录",
  "pos:settleOrder": "订单结算",
  "pos:settlePendingOrder": "结算待结算订单",
  "pos:holdCreate": "挂单",
  "pos:holdCancel": "取消挂单",
  "inventory:createCategory": "新建商品分类",
  "inventory:createProduct": "新建商品",
  "inventory:stockIn": "商品入库",
  "inventory:stockOut": "商品出库",
  "inventory:wastage": "商品报损",
  "inventory:threshold": "修改库存预警阈值",
  "inventory:status": "修改商品上下架",
  "inventory:createStocktake": "新建盘点单",
  "inventory:updateStocktakeItem": "编辑盘点项",
  "inventory:importStocktakeItems": "导入盘点项",
  "inventory:confirmStocktake": "确认盘点",
  "inventory:cancelStocktake": "取消盘点",
  "service:createCategory": "新建服务分类",
  "service:createService": "新建服务",
  "service:updateService": "编辑服务",
  "service:updateStatus": "修改服务上下架",
  "package:create": "销售套餐",
  "package:toggleStatus": "停用/启用套餐",
  "order:refund": "订单退款",
  "appointment:create": "新建预约",
  "appointment:update": "编辑预约",
  "appointment:checkIn": "预约签到",
  "boarding:createCage": "新建笼位",
  "boarding:updateCageStatus": "修改笼位状态",
  "boarding:checkIn": "寄养入住",
  "boarding:checkOut": "寄养退房",
  "settings:updateStore": "修改门店信息",
  "settings:updateBilling": "修改计费规则",
  "settings:staffCreate": "新建员工",
  "settings:staffToggle": "启用/停用员工",
  "settings:updatePrefs": "修改系统偏好",
  "settings:updateMemberRules": "修改会员规则",
  "settings:staffPermissionsSet": "设置员工权限",
  "reminder:markDone": "标记提醒完成",
  "reminder:dismiss": "忽略提醒",
  "reminder:scan": "手动扫描提醒",
  "shift:open": "开班",
  "shift:close": "交班",
  "finance:addExpense": "录入费用",
  "finance:deleteExpense": "删除费用",
  "marketing:createCouponTemplate": "创建券模板",
  "marketing:toggleCouponTemplate": "启用/停用券模板",
  "marketing:issueCoupon": "发放优惠券",
  "marketing:claimCoupon": "会员领券",
  "storage:backup": "数据备份",
  "storage:restore": "数据恢复",
  "storage:chooseBackupDir": "修改备份目录",
  "storage:resetBackupDir": "恢复默认备份目录",
};

// targetType 字段名 → 中文标签
const TARGET_TYPE_LABELS: Record<string, string> = {
  memberId: "会员",
  petId: "宠物",
  orderId: "订单",
  productId: "商品",
  serviceId: "服务",
  packageId: "套餐",
  appointmentId: "预约",
  boardingId: "寄养",
  cageId: "笼位",
  stocktakeId: "盘点单",
  userId: "员工",
  templateId: "券模板",
  couponId: "优惠券",
  shiftId: "班次",
  categoryId: "分类",
  id: "记录",
};

export async function listAuditLogs(args: AuditLogFilter | undefined, _ctx: Ctx): Promise<AuditLogListResult> {
  // 与 UI tabs 上限对齐（近90天）；超出范围的历史日志已由启动链清理删除
  const days = args?.days ? Math.min(Math.max(args.days, 1), 90) : 30;
  const since = new Date();
  since.setDate(since.getDate() - days);

  // 关键词在服务端匹配：动作代码 / 动作中文名 / 摘要 / 操作人姓名，
  // 保证分页后的 total 与筛选结果一致
  const keyword = args?.keyword?.trim();
  let keywordWhere: Record<string, unknown> | undefined;
  if (keyword) {
    const lower = keyword.toLowerCase();
    const matchedActions = Object.entries(ACTION_LABELS)
      .filter(([action, label]) => action.toLowerCase().includes(lower) || label.includes(keyword))
      .map(([action]) => action);
    const matchedUsers = await prisma.user.findMany({
      where: { name: { contains: keyword } },
      select: { id: true },
    });
    keywordWhere = {
      OR: [
        { action: { contains: keyword } },
        { summary: { contains: keyword } },
        ...(matchedActions.length ? [{ action: { in: matchedActions } }] : []),
        ...(matchedUsers.length
          ? [{ userId: { in: matchedUsers.map((u) => u.id) } }]
          : []),
      ],
    };
  }

  const where: Record<string, unknown> = {
    createdAt: { gte: since },
    ...(args?.userId ? { userId: args.userId } : {}),
    ...(args?.action ? { action: args.action } : {}),
    ...(keywordWhere ?? {}),
  };

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: args?.skip ?? 0,
      take: args?.take ?? 50,
    }),
    prisma.auditLog.count({ where }),
  ]);

  const staffIds = [...new Set(logs.map((l) => l.userId).filter(Boolean))] as string[];
  const staffs = staffIds.length
    ? await prisma.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(staffs.map((u) => [u.id, u.name]));

  // 批量关联查询 targetId 的可读名称（会员名/订单号/商品名等）
  const targetIdsByType = new Map<string, Set<string>>();
  for (const l of logs) {
    if (!l.targetType || !l.targetId) continue;
    if (!targetIdsByType.has(l.targetType)) targetIdsByType.set(l.targetType, new Set());
    targetIdsByType.get(l.targetType)!.add(l.targetId);
  }

  const targetLabelMap = new Map<string, string>();
  const collect = (type: string, list: { id: string; label: string }[]) => {
    for (const r of list) targetLabelMap.set(`${type}:${r.id}`, r.label);
  };

  await Promise.all(
    [...targetIdsByType.entries()].map(async ([type, ids]) => {
      const idArr = [...ids];
      switch (type) {
        case "memberId": {
          const rows = await prisma.member.findMany({ where: { id: { in: idArr } }, select: { id: true, name: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.name })));
          break;
        }
        case "orderId": {
          const rows = await prisma.order.findMany({ where: { id: { in: idArr } }, select: { id: true, orderNo: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.orderNo })));
          break;
        }
        case "petId": {
          const rows = await prisma.pet.findMany({ where: { id: { in: idArr } }, select: { id: true, name: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.name })));
          break;
        }
        case "productId": {
          const rows = await prisma.product.findMany({ where: { id: { in: idArr } }, select: { id: true, name: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.name })));
          break;
        }
        case "serviceId": {
          const rows = await prisma.service.findMany({ where: { id: { in: idArr } }, select: { id: true, name: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.name })));
          break;
        }
        case "templateId": {
          const rows = await prisma.couponTemplate.findMany({ where: { id: { in: idArr } }, select: { id: true, name: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.name })));
          break;
        }
        case "cageId": {
          const rows = await prisma.cage.findMany({ where: { id: { in: idArr } }, select: { id: true, code: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.code })));
          break;
        }
        case "stocktakeId": {
          const rows = await prisma.stocktake.findMany({ where: { id: { in: idArr } }, select: { id: true, stocktakeNo: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.stocktakeNo })));
          break;
        }
        case "shiftId": {
          const rows = await prisma.shift.findMany({ where: { id: { in: idArr } }, select: { id: true, shiftNo: true } });
          collect(type, rows.map((r) => ({ id: r.id, label: r.shiftNo })));
          break;
        }
        case "userId": {
          // 已在 nameById 中查过
          for (const id of idArr) {
            const name = nameById.get(id);
            if (name) targetLabelMap.set(`${type}:${id}`, name);
          }
          break;
        }
      }
    })
  );

  const view: AuditLogView[] = logs.map((l) => {
    const typeLabel = l.targetType ? TARGET_TYPE_LABELS[l.targetType] ?? l.targetType : null;
    const label = l.targetType && l.targetId ? targetLabelMap.get(`${l.targetType}:${l.targetId}`) : null;
    return {
      id: l.id,
      userId: l.userId,
      userName: l.userId ? nameById.get(l.userId) ?? null : null,
      action: l.action,
      actionLabel: ACTION_LABELS[l.action] ?? l.action,
      targetType: l.targetType,
      targetId: l.targetId,
      targetLabel: typeLabel && label ? `${typeLabel} ${label}` : typeLabel,
      summary: l.summary,
      createdAt: l.createdAt.toISOString(),
    };
  });
  return { logs: view, total };
}