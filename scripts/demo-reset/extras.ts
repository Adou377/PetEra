// 模拟辅助：寄养计划与结算、盘点、费用、预约、退卡、提成结算单、收尾刷新
import {
  addDays, atHour, chance, datePart, genId, genNo, pick, randInt, rnd, toCents, toYuan,
} from "./common";
import { staffAvailableAt } from "./catalog";
import { add, catalog, members, pkgStates, rows } from "./state";
import { commissionRaw, couponTemplateDefs, createOrder, itemRows, markCardRefunded, getPurchaseCost, orderRows, packageRowByState, type LineDraft } from "./sim";

// ============ 寄养 ============
export type StayPlan = {
  memberId: string;
  petId: string;
  petName: string;
  size: "SMALL" | "MEDIUM" | "LARGE";
  checkIn: Date;
  checkOut: Date | null; // null = 在住
  dailyRate: number;
  cageId: string;
  boardingNo: string;
  isCurrent?: boolean;
  isUnsettled?: boolean;
};
export const stayPlans: StayPlan[] = [];
const cageIntervals = new Map<string, Array<[number, number]>>(); // cageId → [checkIn, checkOut] 时间戳

function sizeForWeight(kg: number): StayPlan["size"] {
  return kg < 8 ? "SMALL" : kg < 20 ? "MEDIUM" : "LARGE";
}
function rateForSize(s: StayPlan["size"]): number {
  return s === "SMALL" ? 80 : s === "MEDIUM" ? 110 : 150;
}
function pickFreeCage(size: StayPlan["size"], from: number, to: number): string | null {
  const fitting = catalog.cages.filter(
    (c) =>
      c.size === size ||
      (size === "SMALL" && c.size === "MEDIUM") ||
      (size === "MEDIUM" && c.size === "LARGE")
  );
  const shuffled = [...fitting].sort(() => rnd() - 0.5);
  for (const c of shuffled) {
    const ivs = cageIntervals.get(c.id) ?? [];
    if (!ivs.some(([a, b]) => from < b && to > a)) return c.id;
  }
  return null;
}

// 生成两年寄养计划（含节假日高峰）+ 当前在住 + 待结算
export function buildBoardingPlan(now: Date, start: Date) {
  const holidayBoost = (m: Date): number => {
    const y = m.getFullYear();
    const mo = m.getMonth();
    if (y === 2025 && mo === 0) return 6; // 2025 春节
    if (y === 2025 && mo === 9) return 5; // 国庆
    if (y === 2026 && mo === 1) return 7; // 2026 春节
    if (y === 2026 && mo === 9) return 5;
    return 0;
  };
  let seq = 1;
  for (let cursor = new Date(start); cursor < now; cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)) {
    const count = randInt(2, 4) + holidayBoost(cursor);
    for (let i = 0; i < count; i++) {
      const m = pick(members.filter((x) => x.joinedAt <= cursor && x.pets.length > 0));
      if (!m) continue;
      const pet = chance(0.7) ? (m.pets.find((p) => p.isDog) ?? pick(m.pets)) : (m.pets.find((p) => !p.isDog) ?? pick(m.pets));
      const size = sizeForWeight(pet.weightKg);
      const monthEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
      const checkIn = atHour(addDays(cursor, randInt(0, Math.max(1, Math.floor((monthEnd.getTime() - cursor.getTime()) / 86400000)))), randInt(9, 19));
      const isHoliday = holidayBoost(cursor) > 0;
      const duration = isHoliday ? randInt(5, 13) : randInt(3, 9);
      const checkOut = addDays(checkIn, duration);
      if (checkOut.getTime() > now.getTime() - 8 * 86400000) continue; // 留出结算余量
      const cageId = pickFreeCage(size, checkIn.getTime(), checkOut.getTime());
      if (!cageId) continue;
      (cageIntervals.get(cageId) ?? cageIntervals.set(cageId, []).get(cageId)!).push([checkIn.getTime(), checkOut.getTime()]);
      stayPlans.push({
        memberId: m.id,
        petId: pet.id,
        petName: pet.name,
        size,
        checkIn,
        checkOut,
        dailyRate: rateForSize(size),
        cageId,
        boardingNo: genNo("BD", checkIn),
      });
      seq++;
    }
  }
  void seq;
  // 当前在住：4 只（1 只逾期未接）
  const currentDef = [
    { daysAgo: 18, expectDays: 6, size: "SMALL" as const, kind: "dog" },
    { daysAgo: 9, expectDays: 8, size: "MEDIUM" as const, kind: "dog" },
    { daysAgo: 6, expectDays: 5, size: "SMALL" as const, kind: "cat" },
    { daysAgo: 12, expectDays: -4, size: "LARGE" as const, kind: "dog" }, // 逾期
  ];
  const usedCages = new Set<string>();
  for (const def of currentDef) {
    const m = pick(members.filter((x) => x.pets.length > 0));
    const pet = def.kind === "cat" ? (m.pets.find((p) => !p.isDog) ?? m.pets[0]!) : (m.pets.find((p) => p.isDog) ?? m.pets[0]!);
    const cage = catalog.cages.find((c) => c.size === def.size && !usedCages.has(c.id))!;
    usedCages.add(cage.id);
    const checkIn = addDays(now, -def.daysAgo);
    stayPlans.push({
      memberId: m.id,
      petId: pet.id,
      petName: pet.name,
      size: def.size,
      checkIn,
      checkOut: null,
      dailyRate: rateForSize(def.size),
      cageId: cage.id,
      boardingNo: genNo("BD", checkIn),
      isCurrent: true,
    });
    const cageRow = getRow("cage", cage.id);
    if (cageRow) cageRow["status"] = "OCCUPIED";
  }
  // 待结算：离店已登记、待结算单未结清（BOARDING_UNSETTLED 提醒源）
  for (const daysAgo of [4, 3]) {
    const m = pick(members.filter((x) => x.pets.length > 0));
    const pet = m.pets[0]!;
    const size = sizeForWeight(pet.weightKg);
    const cage = catalog.cages.find((c) => c.size === size && !usedCages.has(c.id))!;
    usedCages.add(cage.id);
    const checkIn = addDays(now, -(daysAgo + randInt(6, 12)));
    const checkOut = addDays(now, -daysAgo);
    stayPlans.push({
      memberId: m.id,
      petId: pet.id,
      petName: pet.name,
      size,
      checkIn,
      checkOut,
      dailyRate: rateForSize(size),
      cageId: cage.id,
      boardingNo: genNo("BD", checkIn),
      isUnsettled: true,
    });
  }
  // 空置状态点缀：1 个清洁中 / 1 个维护中
  const spare = catalog.cages.filter((c) => !usedCages.has(c.id));
  const cleanRow = getRow("cage", spare[0]!.id);
  if (cleanRow) cleanRow["status"] = "CLEANING";
  const maintRow = getRow("cage", spare[1]!.id);
  if (maintRow) maintRow["status"] = "MAINTENANCE";
}

function getRow(table: string, id: string): Record<string, unknown> | undefined {
  return ((rows[table] ?? []) as Array<Record<string, unknown>>).find((r) => r["id"] === id);
}

// 按天处理寄养入住 / 离店结算
export function boardingsForDay(d: Date): { checkIns: StayPlan[]; checkOuts: StayPlan[] } {
  const checkIns: StayPlan[] = [];
  const checkOuts: StayPlan[] = [];
  for (const s of stayPlans) {
    if (datePart(s.checkIn) === datePart(d)) checkIns.push(s);
    if (s.checkOut && datePart(s.checkOut) === datePart(d) && !s.isCurrent) checkOuts.push(s);
  }
  return { checkIns, checkOuts };
}

export function settleBoarding(s: StayPlan, d: Date): { boardingRowId: string } {
  const boardingRowId = genId("bd");
  const days = Math.max(1, Math.round((d.getTime() - s.checkIn.getTime()) / 86400000));
  const standardCents = days * s.dailyRate * 100;
  const member = members.find((m) => m.id === s.memberId)!;
  const staffs = staffAvailableAt(d);
  const benefit = member.memberExpiresAt && member.memberExpiresAt > d && member.principal + member.gift > 0
    ? ({ NORMAL: 1, SILVER: 0.98, GOLD: 0.95, DIAMOND: 0.9 } as Record<string, number>)[member.level] ?? 1
    : 1;
  const lines: LineDraft[] = [
    {
      kind: "BOARDING_FEE",
      name: `寄养结算 · ${s.boardingNo}（${s.petName}）`,
      qty: 1,
      unitCents: standardCents,
      discountRate: benefit,
    },
  ];
  const { orderId } = createOrder({
    date: d,
    member,
    lines,
    staffId: staffs.length > 0 ? pick(staffs).id : null,
    depositCents: 200 * 100,
    remark: "寄养离店结算",
    couponDisabled: true,
  });
  const orderRow = orderRows().get(orderId);
  const actualCents = toCents((orderRow?.["actualAmount"] as number) ?? standardCents * benefit);
  add("boarding", {
    id: boardingRowId,
    boardingNo: s.boardingNo,
    memberId: s.memberId,
    petId: s.petId,
    cageId: s.cageId,
    staffId: staffs.length > 0 ? pick(staffs).id : null,
    appointmentId: null,
    checkInAt: s.checkIn,
    expectedCheckOutAt: addDays(s.checkIn, Math.max(1, days - randInt(0, 1))),
    actualCheckOutAt: d,
    dailyRate: s.dailyRate,
    deposit: 200,
    totalFee: toYuan(actualCents),
    discountAmount: toYuan(standardCents - actualCents),
    extraFee: 0,
    status: "CHECKED_OUT",
    feedingNotes: chance(0.6) ? pick(["每日两餐，按时喂药", "肠胃敏感，喂处方粮", "早晚遛弯各 20 分钟", "胆小，多安抚"]) : null,
    emergencyContact: `${member.name} ${member.phone}`,
    orderId,
    createdAt: s.checkIn,
    updatedAt: d,
  });
  return { boardingRowId };
}

// 待结算：离店登记生成 PENDING 单（同 registerBoardingCheckOut 逻辑）
export function registerUnsettledCheckout(s: StayPlan, now: Date): void {
  const boardingRowId = genId("bd");
  const days = Math.max(1, Math.round((s.checkOut!.getTime() - s.checkIn.getTime()) / 86400000));
  const standardCents = days * s.dailyRate * 100;
  const member = members.find((m) => m.id === s.memberId)!;
  const staffs = staffAvailableAt(s.checkOut!);
  const { orderId } = createOrder({
    date: s.checkOut!,
    member,
    lines: [
      {
        kind: "BOARDING_FEE",
        name: `寄养结算 · ${s.boardingNo}（${s.petName}）`,
        qty: 1,
        unitCents: standardCents,
        discountRate: 1,
      },
    ],
    staffId: staffs.length > 0 ? pick(staffs).id : null,
    status: "PENDING",
    couponDisabled: true,
    balanceDisabled: true,
  });
  // 与 registerBoardingCheckOut 一致：待结算单 actualAmount = 0，折扣交结算引擎
  const orderRow = orderRows().get(orderId);
  if (orderRow) {
    orderRow["actualAmount"] = 0;
    orderRow["discountAmount"] = 0;
    orderRow["waiveAmount"] = 0;
  }
  const items = ((rows["orderItem"] ?? []) as Array<Record<string, unknown>>).filter((r) => r["orderId"] === orderId);
  for (const it of items) {
    it["subtotal"] = toYuan(standardCents);
    it["paidAmount"] = 0;
  }
  add("boarding", {
    id: boardingRowId,
    boardingNo: s.boardingNo,
    memberId: s.memberId,
    petId: s.petId,
    cageId: s.cageId,
    staffId: staffs.length > 0 ? pick(staffs).id : null,
    appointmentId: null,
    checkInAt: s.checkIn,
    expectedCheckOutAt: addDays(s.checkIn, days - 1),
    actualCheckOutAt: s.checkOut,
    dailyRate: s.dailyRate,
    deposit: 200,
    totalFee: toYuan(standardCents),
    discountAmount: 0,
    extraFee: 0,
    status: "CHECKED_OUT",
    feedingNotes: null,
    emergencyContact: `${member.name} ${member.phone}`,
    orderId,
    createdAt: s.checkIn,
    updatedAt: s.checkOut,
  });
}

// 在住寄养登记（当前 CHECKED_IN）
export function registerCurrentBoarding(s: StayPlan): void {
  const member = members.find((m) => m.id === s.memberId)!;
  const days = randInt(5, 10);
  add("boarding", {
    id: genId("bd"),
    boardingNo: s.boardingNo,
    memberId: s.memberId,
    petId: s.petId,
    cageId: s.cageId,
    staffId: pick(staffAvailableAt(s.checkIn)).id,
    appointmentId: null,
    checkInAt: s.checkIn,
    expectedCheckOutAt: addDays(s.checkIn, days),
    actualCheckOutAt: null,
    dailyRate: s.dailyRate,
    deposit: 200,
    totalFee: null,
    discountAmount: 0,
    extraFee: 0,
    status: "CHECKED_IN",
    feedingNotes: pick(["每日两餐，早晚各一次", "需要每日梳毛", "按时喂保健品", "活泼好动，注意运动量"]),
    emergencyContact: `${member.name} ${member.phone}`,
    orderId: null,
    createdAt: s.checkIn,
    updatedAt: s.checkIn,
  });
}

// ============ 盘点 ============
export const stocktakeDates = [
  new Date(2025, 3, 7), new Date(2025, 6, 7), new Date(2025, 9, 9),
  new Date(2026, 0, 8), new Date(2026, 3, 8), new Date(2026, 6, 8),
  new Date(2026, 9, 9),
];
export function runStocktake(d: Date, now: Date) {
  const isDraft = datePart(d) === datePart(now);
  const no = genNo("PD", d);
  const staffs = staffAvailableAt(d);
  const stocktakeId = genId("stk");
  const products = catalog.products.filter((p) => p.skus.length === 0 && p.stock > 0);
  const chosen = products.sort(() => rnd() - 0.5).slice(0, Math.min(10, products.length));
  let hasDiff = false;
  for (const p of chosen) {
    const bookQty = p.stock;
    const diff = chance(0.45) ? pick([-1, 1]) * randInt(1, 3) : 0;
    if (diff !== 0) hasDiff = true;
    add("stocktakeItem", {
      id: genId("sti"),
      stocktakeId,
      productId: p.id,
      bookQty,
      actualQty: bookQty + diff,
      diff,
    });
    if (!isDraft && diff !== 0) {
      p.stock = bookQty + diff;
      if (p.batchTracked && p.batches.length > 0) {
        p.batches[p.batches.length - 1]!.quantity += diff;
      }
      add("stockLog", {
        id: genId("slg"),
        productId: p.id,
        skuId: null,
        type: "ADJUST",
        quantity: diff,
        balanceAfter: p.stock,
        orderId: null,
        batchId: null,
        remark: `盘点调整（${no}）`,
        createdAt: d,
      });
    }
  }
  add("stocktake", {
    id: stocktakeId,
    stocktakeNo: no,
    status: isDraft ? "DRAFT" : "CONFIRMED",
    remark: isDraft ? "月底例行盘点" : pick(["季度盘点", "月度抽盘"]),
    staffId: staffs.length > 0 ? pick(staffs).id : null,
    createdAt: d,
    confirmedAt: isDraft ? null : d,
  });
}

// ============ 费用 ============
export function monthlyExpenses(monthStart: Date, monthKey: string) {
  const staffs = catalog.staffs.filter(
    (s) => s.hireDate <= monthStart && (s.activeUntil === null || monthStart <= s.activeUntil)
  );
  const salary = staffs.reduce((sum, s) => sum + s.baseSalary, 0);
  const addExp = (day: number, category: string, amount: number, remark: string | null) => {
    const at = Math.min(new Date(monthStart.getFullYear(), monthStart.getMonth(), day).getTime(), Date.now());
    add("expense", {
      id: genId("exp"),
      category,
      amount: Math.round(amount * 100) / 100,
      occurredAt: new Date(at),
      remark,
      staffId: null,
      createdAt: new Date(at),
    });
  };
  addExp(1, "房租", 8000, "店面月租");
  addExp(5, "水电", Math.round(400 + rnd() * 900), null);
  addExp(10, "工资", salary, `${staffs.length} 名员工月薪`);
  const purchaseCost = getPurchaseCost(monthKey);
  if (purchaseCost > 0) {
    addExp(28, "采购", purchaseCost / 100, "当月商品进货");
  }
  if (chance(0.18)) {
    addExp(randInt(12, 25), "其他", Math.round(80 + rnd() * 400), pick(["设备维修", "门店物料", "宣传印刷", "绿植养护"]));
  }
}

// ============ 预约 ============
export function buildAppointments(now: Date, start: Date) {
  const pastCount = 80;
  for (let i = 0; i < pastCount; i++) {
    const at = new Date(start.getTime() + rnd() * (now.getTime() - start.getTime() - 2 * 86400000));
    const pool = members.filter((x) => x.joinedAt <= at && x.pets.length > 0);
    if (pool.length === 0) continue;
    const m = pick(pool);
    const pet = pick(m.pets);
    const svc = pick(catalog.services.filter((s) => !s.offSaleAfter || at <= s.offSaleAfter));
    const staffPool = staffAvailableAt(at);
    const st = staffPool.length > 0 && chance(0.9) ? pick(staffPool) : pick(catalog.staffs);
    const roll = rnd();
    const status = roll < 0.62 ? "COMPLETED" : roll < 0.82 ? "CANCELLED" : "PENDING";
    const startAt = atHour(at, randInt(9, 18), chance(0.5) ? 0 : 30);
    add("appointment", {
      id: genId("apt"),
      memberId: m.id,
      petId: pet.id,
      staffId: st?.id ?? null,
      kind: "SERVICE",
      serviceId: svc.id,
      cageId: null,
      startAt,
      endAt: new Date(startAt.getTime() + (svc.durationMin ?? 60) * 60000),
      status,
      note: chance(0.3) ? pick(["首次到店", "老客户约固定美容师", "希望安排上午", "皮肤敏感，用温和洗护"]) : null,
      orderId: null,
      createdAt: addDays(startAt, -randInt(1, 5)),
      updatedAt: startAt,
    });
  }
  // 未来一周：服务预约
  const futureStaff = staffAvailableAt(now);
  for (let i = 0; i < 8; i++) {
    const m = pick(members.filter((x) => x.pets.length > 0));
    const pet = pick(m.pets);
    const svc = pick(catalog.services.filter((s) => !s.offSaleAfter));
    const st = futureStaff.length > 0 ? pick(futureStaff) : pick(catalog.staffs);
    const day = addDays(now, randInt(1, 7));
    const startAt = atHour(day, randInt(9, 18), chance(0.5) ? 0 : 30);
    add("appointment", {
      id: genId("apt"),
      memberId: m.id,
      petId: pet.id,
      staffId: st?.id ?? null,
      kind: "SERVICE",
      serviceId: svc.id,
      cageId: null,
      startAt,
      endAt: new Date(startAt.getTime() + (svc.durationMin ?? 60) * 60000),
      status: chance(0.6) ? "CONFIRMED" : "PENDING",
      note: null,
      orderId: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  // 未来寄养预约（占笼位）
  const usedCages = new Set(
    stayPlans.filter((s) => s.isCurrent).map((s) => s.cageId)
  );
  for (let i = 0; i < 2; i++) {
    const m = pick(members.filter((x) => x.pets.length > 0));
    const pet = m.pets[0]!;
    const size = sizeForWeightPublic(pet.weightKg);
    const cage = catalog.cages.find((c) => c.size === size && !usedCages.has(c.id));
    if (!cage) continue;
    usedCages.add(cage.id);
    const day = addDays(now, randInt(2, 10));
    add("appointment", {
      id: genId("apt"),
      memberId: m.id,
      petId: pet.id,
      staffId: futureStaff[0]?.id ?? null,
      kind: "BOARDING",
      serviceId: null,
      cageId: cage.id,
      startAt: atHour(day, 10),
      endAt: atHour(addDays(day, randInt(4, 9)), 18),
      status: "CONFIRMED",
      note: "寄养预约（已定笼位）",
      orderId: null,
      createdAt: now,
      updatedAt: now,
    });
  }
}
function sizeForWeightPublic(kg: number): "SMALL" | "MEDIUM" | "LARGE" {
  return kg < 8 ? "SMALL" : kg < 20 ? "MEDIUM" : "LARGE";
}

// ============ 退卡 ============
export function processCardRefunds(now: Date) {
  const candidates = members.filter(
    (m) => m.memberExpiresAt !== null && m.memberExpiresAt < now && m.principal + m.gift >= 20000 && m.principal > 0
  );
  const chosen = candidates.sort(() => rnd() - 0.5).slice(0, 2);
  for (const m of chosen) {
    const at = addDays(now, -randInt(30, 120));
    const balanceBeforeCents = m.principal + m.gift;
    const refundCents = m.principal;
    add("balanceLog", {
      id: genId("blg"),
      memberId: m.id,
      type: "REFUND_CARD",
      amount: -m.principal,
      giftAmount: -m.gift,
      balanceAfter: 0,
      orderId: null,
      staffId: null,
      remark: "会员退卡清户",
      createdAt: at,
    });
    add("cardRefundLog", {
      id: genId("crl"),
      memberId: m.id,
      refundAmount: toYuan(refundCents),
      refundMethod: pick(["CASH", "WECHAT", "ALIPAY"]),
      balanceBefore: toYuan(balanceBeforeCents),
      balanceAfter: 0,
      giftDeducted: toYuan(m.gift),
      discountDeducted: 0,
      feeDeducted: 0,
      levelBefore: m.level,
      remark: "客户主动退卡",
      staffId: null,
      createdAt: at,
    });
    m.principal = 0;
    m.gift = 0;
    m.level = "NORMAL";
    m.memberExpiresAt = null;
    markCardRefunded(m.id);
  }
}

// ============ 提成结算单 ============
export function buildCommissionPeriods(now: Date) {
  const periodDefs: Array<{ period: string; status: string; confirmedAt: Date | null; paidAt: Date | null }> = [
    { period: "2026-10", status: "PAID", confirmedAt: new Date(2026, 10, 3), paidAt: new Date(2026, 10, 8) },
    { period: "2026-11", status: "CONFIRMED", confirmedAt: new Date(2026, 11, 2), paidAt: null },
    { period: "2026-12", status: "DRAFT", confirmedAt: null, paidAt: null },
  ];
  for (const staff of catalog.staffs) {
    for (const def of periodDefs) {
      const items = commissionRaw.filter((r) => {
        if (r.staffId !== staff.id) return false;
        const d = r.occurredAt;
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` === def.period && d <= now;
      });
      if (items.length === 0) continue;
      const periodId = genId("cpr");
      let revenueCents = 0;
      let commissionCents = 0;
      let serviceCount = 0;
      for (const it of items) {
        const meta = itemRows().get(it.orderItemId)!;
        const refundedCents = (meta?.["refundedCents"] as number) ?? 0;
        const refundedQty = (meta?.["refundedQty"] as number) ?? 0;
        const effectiveQty = Math.max(0, it.quantity - refundedQty);
        if (effectiveQty <= 0) continue;
        const revenue = Math.max(0, it.paidCents - refundedCents);
        const commission =
          it.commissionType === "PERCENT" && it.commissionRate !== null
            ? Math.round((revenue * it.commissionRate) / 100)
            : it.commissionType === "FIXED" && it.commissionFixed !== null
              ? toCents(it.commissionFixed) * effectiveQty
              : 0;
        revenueCents += revenue;
        commissionCents += commission;
        serviceCount += effectiveQty;
        add("commissionPeriodItem", {
          id: genId("cpri"),
          periodId,
          orderItemId: it.orderItemId,
          orderNo: it.orderNo,
          occurredAt: it.occurredAt,
          staffId: it.staffId || null,
          serviceName: it.serviceName,
          quantity: it.quantity,
          effectiveQuantity: effectiveQty,
          unitPrice: it.unitPrice,
          revenue: toYuan(revenue),
          refundedAmount: toYuan(refundedCents),
          commissionType: it.commissionType,
          commissionRate: it.commissionRate,
          commissionFixed: it.commissionFixed,
          commission: toYuan(commission),
          estimated: false,
        });
      }
      if (serviceCount === 0) continue;
      add("commissionPeriod", {
        id: periodId,
        staffId: staff.id,
        period: def.period,
        status: def.status,
        serviceCount,
        revenue: toYuan(revenueCents),
        commission: toYuan(commissionCents),
        confirmedAt: def.confirmedAt,
        paidAt: def.paidAt,
        voidedAt: null,
        voidReason: null,
        note: null,
        createdAt: new Date(2026, Number(def.period.slice(5, 7)) - 1 + 1, 1),
        updatedAt: def.paidAt ?? def.confirmedAt ?? now,
      });
    }
  }
  void now;
}

// ============ 收尾刷新 ============
export function finalize(now: Date) {
  // 会员最终状态
  for (const m of members) {
    const row = rowOf("member", m.id);
    if (!row) continue;
    row["balance"] = toYuan(m.principal + m.gift);
    row["giftBalance"] = toYuan(m.gift);
    row["memberLevel"] = m.level;
    row["memberExpiresAt"] = m.memberExpiresAt;
    row["lastRechargeAt"] = m.lastRechargeAt;
    row["accumulatedDiscount"] = toYuan(m.accumulatedDiscountCents);
    row["updatedAt"] = now;
  }
  // 套餐最终状态
  for (const st of pkgStates) {
    const rowId = packageRowByState.get(st.id);
    const row = rowId ? rowOf("package", rowId) : undefined;
    if (!row) continue;
    if (st.status === "ACTIVE" && st.expiresAt < now) st.status = "EXPIRED";
    row["status"] = st.status;
    row["updatedAt"] = now;
  }
  // 商品库存/效期/预警线
  const lowStockTargets = new Set([5, 10, 13]); // 磨牙棒 / 宠物窝垫 / 体内驱虫片 → 触发库存预警
  catalog.products.forEach((p, idx) => {
    const row = rowOf("product", p.id);
    if (!row) return;
    const total = p.skus.length > 0 ? p.skus.reduce((s, k) => s + k.stock, 0) : p.stock;
    row["stock"] = total;
    if (p.batches.length > 0) {
      const latest = p.batches.reduce((a, b) => (b.expiryDate > a.expiryDate ? b : a));
      row["productionDate"] = latest.productionDate;
      row["expiryDate"] = latest.expiryDate;
    }
    if (lowStockTargets.has(idx)) {
      row["warningThreshold"] = total + randInt(2, 5);
    } else {
      row["warningThreshold"] = pick([8, 10, 12, 15, 20]);
    }
    row["updatedAt"] = now;
  });
  // 批次剩余量
  for (const p of catalog.products) {
    for (const b of p.batches) {
      const row = rowOf("productBatch", b.id);
      if (row) row["quantity"] = Math.max(0, b.quantity);
    }
  }
  // 优惠券过期/作废
  const coupons = (rows["coupon"] ?? []) as Array<Record<string, unknown>>;
  const available = coupons.filter((c) => c["status"] === "AVAILABLE");
  let cancelled = 0;
  for (const c of available) {
    if ((c["expiresAt"] as Date) < now) {
      c["status"] = "EXPIRED";
    } else if (cancelled < 2 && chance(0.1)) {
      c["status"] = "CANCELLED";
      cancelled++;
    }
  }
  // 模板发行量
  for (const t of couponTemplateDefs) {
    const row = rowOf("couponTemplate", t.id);
    if (row) row["issuedCount"] = coupons.filter((c) => c["templateId"] === t.id).length;
  }
}
function rowOf(table: string, id: string): Record<string, unknown> | undefined {
  return ((rows[table] ?? []) as Array<Record<string, unknown>>).find((r) => r["id"] === id);
}
