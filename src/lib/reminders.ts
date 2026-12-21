// 智能提醒引擎（P0-T4）— server-only，仅服务端可调用
// 幂等扫描六类来源（会员生日 / 疫苗到期 / 寄养到期 / 库存预警 / 会员权益到期 / 寄养待结算超 1 天），
// 按 refKey（type:refId[:年度]）upsert PENDING；同一事项未处理不重复生成，
// 处理后（DONE/DISMISSED）不再重新生成（生日类跨年度因 refKey 含年份可再生成）。
import "server-only";

import { prisma } from "@/lib/prisma";
import { getLevelByKey, resolveLevels } from "@/lib/member-level";
import { dateKey, dayStart } from "@/lib/date";
import { formatCents } from "@/lib/format";
import type { Tx } from "@/lib/ledger";

export type ScanRemindersResult = {
  disabled: boolean;
  created: number;
  resolved: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// 目标日期相对基准日期相差的整天数（目标在未来为正）
function dayDiff(base: Date, target: Date): number {
  return Math.round(
    (dayStart(target).getTime() - dayStart(base).getTime()) / DAY_MS
  );
}

function withinDays(target: Date, base: Date, min: number, max: number): boolean {
  const diff = dayDiff(base, target);
  return diff >= min && diff <= max;
}

// 取年度生日（处理 2 月 29 日在平年回退到 2 月 28 日）
function birthdayInYear(birthday: Date, year: number): Date {
  const month = birthday.getMonth();
  const day = birthday.getDate();
  if (month === 1 && day === 29) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return new Date(year, isLeap ? 1 : 1, isLeap ? 29 : 28);
  }
  return new Date(year, month, day);
}

function formatMD(d: Date): string {
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

// 幂等创建：refKey 已存在（含已处理）则跳过
async function createIfAbsent(
  tx: Tx,
  data: {
    refKey: string;
    type:
      | "BIRTHDAY"
      | "VACCINE"
      | "BOARDING_EXPIRY"
      | "STOCK_LOW"
      | "MEMBER_EXPIRY"
      | "BOARDING_UNSETTLED";
    memberId?: string | null;
    petId?: string | null;
    productId?: string | null;
    title: string;
    detail?: string | null;
    dueAt: Date;
  }
): Promise<boolean> {
  const existing = await tx.reminder.findUnique({
    where: { refKey: data.refKey },
    select: { id: true },
  });
  if (existing) return false;
  await tx.reminder.create({
    data: {
      refKey: data.refKey,
      type: data.type,
      memberId: data.memberId ?? null,
      petId: data.petId ?? null,
      productId: data.productId ?? null,
      title: data.title,
      detail: data.detail ?? null,
      dueAt: data.dueAt,
      status: "PENDING",
    },
  });
  return true;
}

// 扫描并生成提醒。now 可注入（测试/脚本用）。
export async function scanReminders(
  now: Date = new Date()
): Promise<ScanRemindersResult> {
  return await prisma.$transaction(async (tx) => {
    const settings = await tx.storeSettings.findUnique({ where: { id: 1 } });
    // 总开关关闭：不生成新提醒（已有提醒保留）
    if (settings && settings.reminderEnabled === false) {
      return { disabled: true, created: 0, resolved: 0 };
    }

    let created = 0;

    // 1. 会员生日：月日落在 [今天, 今天+7]（含跨年窗口，需检查当年与次年）
    const members = await tx.member.findMany({
      where: { birthday: { not: null } },
      select: { id: true, name: true, phone: true, birthday: true },
    });
    for (const m of members) {
      if (!m.birthday) continue;
      for (const year of [now.getFullYear(), now.getFullYear() + 1]) {
        const due = birthdayInYear(m.birthday, year);
        if (!withinDays(due, now, 0, 7)) continue;
        const days = dayDiff(now, due);
        const ok = await createIfAbsent(tx, {
          refKey: `BIRTHDAY:${m.id}:${year}`,
          type: "BIRTHDAY",
          memberId: m.id,
          title: `会员生日：${m.name}（${formatMD(due)}）`,
          detail: `${m.phone}${days === 0 ? " · 今天生日" : ` · 还有 ${days} 天生日`}`,
          dueAt: due,
        });
        if (ok) created++;
      }
    }

    // 2. 疫苗到期：nextDueDate ∈ [今天, 今天+7]
    const vaccines = await tx.petVaccine.findMany({
      where: { nextDueDate: { not: null } },
      include: { pet: { select: { id: true, name: true, memberId: true } } },
    });
    for (const v of vaccines) {
      if (!v.nextDueDate) continue;
      if (!withinDays(v.nextDueDate, now, 0, 7)) continue;
      const due = dayStart(v.nextDueDate);
      const ok = await createIfAbsent(tx, {
        refKey: `VACCINE:${v.id}`,
        type: "VACCINE",
        memberId: v.pet.memberId,
        petId: v.petId,
        title: `${v.pet.name} 疫苗到期：${v.name}`,
        detail: `应于 ${dateKey(due)} 前完成接种`,
        dueAt: due,
      });
      if (ok) created++;
    }

    // 3. 寄养到期：CHECKED_IN 且 expectedCheckOutAt ∈ [今天, 今天+1]（前 1 天及当天）
    const boardings = await tx.boarding.findMany({
      where: { status: "CHECKED_IN" },
      include: { pet: { select: { id: true, name: true, memberId: true } } },
    });
    for (const b of boardings) {
      if (!withinDays(b.expectedCheckOutAt, now, 0, 1)) continue;
      const due = dayStart(b.expectedCheckOutAt);
      const days = dayDiff(now, due);
      const ok = await createIfAbsent(tx, {
        refKey: `BOARDING_EXPIRY:${b.id}`,
        type: "BOARDING_EXPIRY",
        memberId: b.memberId,
        petId: b.petId,
        title: `${b.pet.name} 寄养即将到期`,
        detail: `预计离店 ${dateKey(due)}${days === 0 ? "（今天）" : "（明天）"}`,
        dueAt: due,
      });
      if (ok) created++;
    }

    // 4. 库存预警：在售、阈值>0、库存 ≤ 阈值
    const products = await tx.product.findMany({
      where: { status: "ON_SALE", warningThreshold: { gt: 0 } },
      select: {
        id: true,
        name: true,
        spec: true,
        stock: true,
        warningThreshold: true,
      },
    });
    for (const p of products) {
      if (p.stock > p.warningThreshold) continue;
      const ok = await createIfAbsent(tx, {
        refKey: `STOCK_LOW:${p.id}`,
        type: "STOCK_LOW",
        productId: p.id,
        title: `库存预警：${p.name}`,
        detail: `${p.spec ? `${p.spec} · ` : ""}剩余 ${p.stock} 件，预警阈值 ${p.warningThreshold} 件`,
        dueAt: now,
      });
      if (ok) created++;
    }

    // 5. 会员权益到期：到期日 ∈ [今天, 今天+memberExpiryReminderDays]
    //    去重键 = 会员 + 到期日（同一会员同一到期日仅生成一次）
    const reminderDays = settings?.memberExpiryReminderDays ?? 30;
    const levels = resolveLevels(settings?.memberLevelConfig);
    const expiringMembers = await tx.member.findMany({
      where: { memberExpiresAt: { not: null } },
      select: {
        id: true,
        name: true,
        memberLevel: true,
        memberExpiresAt: true,
        balance: true,
      },
    });
    for (const m of expiringMembers) {
      if (!m.memberExpiresAt) continue;
      if (!withinDays(m.memberExpiresAt, now, 0, reminderDays)) continue;
      const due = dayStart(m.memberExpiresAt);
      const level = getLevelByKey(m.memberLevel, levels);
      const days = dayDiff(now, due);
      const renewCents = settings?.renewRequireLevelThreshold
        ? level.renewThreshold
        : level.rechargeThreshold;
      const ok = await createIfAbsent(tx, {
        refKey: `MEMBER_EXPIRY:${m.id}:${dateKey(due).replaceAll("-", "")}`,
        type: "MEMBER_EXPIRY",
        memberId: m.id,
        title: `会员即将到期：${m.name}（${level.label}）`,
        detail: `到期日 ${dateKey(due)} · 当前余额 ¥${Number(m.balance).toFixed(2)} · 本次充值 ¥${formatCents(renewCents)} 可保级/开通${level.label}${days === 0 ? " · 今天到期" : ` · 还有 ${days} 天`}`,
        dueAt: due,
      });
      if (ok) created++;
    }

    // 6. 寄养待结算超 1 天：BOARDING 来源 PENDING 单（登记离店生成）创建满 1 天仍在挂账。
    //    待结算单不限期保留、不自动关闭，仅通过提醒提示店员到收银台结清。
    const overdueBefore = new Date(now.getTime() - DAY_MS);
    const unsettledOrders = await tx.order.findMany({
      where: {
        status: "PENDING",
        createdAt: { lte: overdueBefore },
        boardings: { some: {} },
      },
      include: {
        boardings: {
          take: 1,
          include: {
            pet: { select: { id: true, name: true } },
            cage: { select: { code: true } },
          },
        },
      },
    });
    for (const o of unsettledOrders) {
      const b = o.boardings[0];
      if (!b) continue;
      const days = Math.max(
        1,
        Math.floor((now.getTime() - o.createdAt.getTime()) / DAY_MS)
      );
      const ok = await createIfAbsent(tx, {
        refKey: `BOARDING_UNSETTLED:${o.id}`,
        type: "BOARDING_UNSETTLED",
        memberId: o.memberId ?? b.memberId,
        petId: b.petId,
        title: `寄养待结算超 1 天：${b.pet.name}`,
        detail: `寄养单 ${b.boardingNo}（${b.cage.code} 笼）已登记离店 ${days} 天，待结算单 ${o.orderNo} 尚未结清，请到收银台「待结算」中结清`,
        dueAt: new Date(o.createdAt.getTime() + DAY_MS),
      });
      if (ok) created++;
    }

    // 7. 库存恢复自动处理：PENDING 库存预警对应商品已回升（或下架/删除）→ DONE
    let resolved = 0;
    const pendingStock = await tx.reminder.findMany({
      where: { type: "STOCK_LOW", status: "PENDING" },
      select: { id: true, productId: true },
    });
    for (const r of pendingStock) {
      if (!r.productId) continue;
      const p = await tx.product.findUnique({
        where: { id: r.productId },
        select: { status: true, stock: true, warningThreshold: true },
      });
      const recovered =
        !p || p.status === "OFF_SALE" || p.stock > p.warningThreshold;
      if (recovered) {
        await tx.reminder.update({
          where: { id: r.id },
          data: { status: "DONE", resolvedAt: now },
        });
        resolved++;
      }
    }

    // 8. 寄养待结算已结清（订单不再 PENDING）→ 对应提醒自动完成
    const pendingUnsettled = await tx.reminder.findMany({
      where: { type: "BOARDING_UNSETTLED", status: "PENDING" },
      select: { id: true, refKey: true },
    });
    for (const r of pendingUnsettled) {
      const orderId = r.refKey.split(":")[1];
      if (!orderId) continue;
      const o = await tx.order.findUnique({
        where: { id: orderId },
        select: { status: true },
      });
      if (!o || o.status !== "PENDING") {
        await tx.reminder.update({
          where: { id: r.id },
          data: { status: "DONE", resolvedAt: now },
        });
        resolved++;
      }
    }

    return { disabled: false, created, resolved };
  });
}
