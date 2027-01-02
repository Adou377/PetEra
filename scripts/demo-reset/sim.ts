// 时间线模拟核心：订单引擎、储值流水、套餐核销、退款、优惠券
import {
  addDays, allocateCents, atHour, chance, datePart, genId, genNo, pick, pickW, randInt, rnd, toCents, toYuan,
} from "./common";
import { purchaseIn, staffAvailableAt } from "./catalog";
import {
  add, catalog, deductStock, get, LEVELS, members, pkgStates, recordMonthRevenue,
  returnStock, type MemberState,
} from "./state";

// ============ 券模板 ============
export const couponTemplates = [
  { id: genId("cpt"), name: "新客立减 20 元", type: "FIXED_AMOUNT" as const, threshold: 100, value: 20, startAt: new Date(2025, 0, 1), endAt: new Date(2025, 11, 31), status: "ON_SALE" },
  { id: genId("cpt"), name: "满 300 减 40", type: "FIXED_AMOUNT" as const, threshold: 300, value: 40, startAt: new Date(2026, 0, 1), endAt: new Date(2027, 2, 31), status: "ON_SALE" },
  { id: genId("cpt"), name: "服务 9 折券", type: "DISCOUNT" as const, threshold: 0, value: 10, startAt: new Date(2026, 5, 1), endAt: new Date(2026, 11, 31), status: "ON_SALE" },
];

/** 券模板落库行（须在发券前调用） */
export function initCouponTemplates() {
  for (const t of couponTemplates) {
    add("couponTemplate", {
      id: t.id,
      name: t.name,
      type: t.type,
      threshold: t.threshold,
      value: t.value,
      totalCount: -1,
      issuedCount: 0,
      perMemberLimit: 1,
      startAt: t.startAt,
      endAt: t.endAt,
      status: t.status,
      createdAt: t.startAt,
    });
  }
}

let couponCodeSeq = 1;
function nextCouponCode(): string {
  return `CP${String(10000000 + couponCodeSeq++).slice(1)}`;
}

// ============ 运行时索引 ============
const orderRowById = new Map<string, Record<string, unknown>>();
const itemRowById = new Map<string, Record<string, unknown>>();
export type CommissionRaw = {
  orderItemId: string; orderNo: string; occurredAt: Date; staffId: string;
  serviceName: string; quantity: number; unitPrice: number; paidCents: number;
  commissionType: "PERCENT" | "FIXED"; commissionRate: number | null; commissionFixed: number | null;
};
export const commissionRaw: CommissionRaw[] = [];
const giftUsedByOrder = new Map<string, number>(); // orderId → 本单消耗的赠送金（分）
const refundSchedule = new Map<string, Array<{ orderId: string; kind: "FULL" | "PARTIAL" }>>();
export const packageRowByState = new Map<string, string>(); // pkgState.id → package row id
const cardRefundedMembers = new Set<string>();

export function pickMemberAt(d: Date): MemberState | null {
  const pool = members.filter((m) => m.joinedAt <= d);
  if (pool.length === 0) return null;
  // 轻微偏向近期会员
  return pool[Math.floor(Math.pow(rnd(), 1.3) * pool.length)] as MemberState;
}

function memberBenefitAt(m: MemberState, d: Date) {
  const expires = m.memberExpiresAt;
  const active = !!expires && expires.getTime() > d.getTime() && m.principal + m.gift > 0;
  const lv = LEVELS[m.level] ?? LEVELS.NORMAL!;
  return active ? lv : { service: 1, product: 1, boarding: 1 };
}

function weightForPrice(price: number): number {
  return 10 / Math.pow(price, 0.7);
}

function servicesOnSaleAt(d: Date) {
  return catalog.services.filter((s) => !s.offSaleAfter || d <= s.offSaleAfter);
}
function productsOnSaleAt() {
  return catalog.products;
}
function pkgTypesOnSaleAt(d: Date) {
  return catalog.pkgTypes.filter((t) => !t.offSaleAfter || d <= t.offSaleAfter);
}

// ============ 订单行草稿 ============
export type LineDraft = {
  kind: "SERVICE" | "PRODUCT" | "PACKAGE" | "PACKAGE_REDEMPTION" | "BOARDING_FEE";
  name: string;
  qty: number;
  unitCents: number; // 原价单价
  discountRate: number; // 会员折扣率（1 = 无折扣）
  serviceId?: string | null;
  productId?: string | null;
  skuId?: string | null;
  packageId?: string | null; // 核销行：已售套餐 id
  packageTypeId?: string | null; // 购买行：套餐类型 id
  redeemKind?: "SERVICE" | "PRODUCT" | null;
  staffId?: string | null;
  costPrice?: number | null;
  commission?: CommissionRaw | null;
  packageName?: string | null;
};

export type CreateOrderInput = {
  date: Date;
  member: MemberState | null;
  lines: LineDraft[];
  staffId: string | null;
  status?: "PAID" | "PENDING" | "CANCELLED";
  couponDisabled?: boolean;
  balanceDisabled?: boolean;
  depositCents?: number; // 寄养押金抵充
  remark?: string | null;
  boardings?: Array<{ boardingRowId: string }>; // 结算关联的寄养记录
};

// 创建订单（PAID 全流程 / PENDING 挂单 / CANCELLED 取消单）
export function createOrder(input: CreateOrderInput): { orderId: string; orderNo: string } {
  const d = input.date;
  const orderId = genId("ord");
  const orderNo = genNo("ORD", d);
  const lines = input.lines;
  const totalCents = lines.reduce((s, l) => s + l.unitCents * l.qty, 0);
  const subtotalCents = lines.map((l) => Math.round(l.unitCents * l.qty * l.discountRate));
  const baseCents = subtotalCents.reduce((s, x) => s + x, 0);

  // 会员折扣累计（仅等级折扣部分）
  if (input.member) {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      if (l.discountRate < 1 && l.kind !== "PACKAGE_REDEMPTION") {
        input.member.accumulatedDiscountCents += l.unitCents * l.qty - subtotalCents[i]!;
      }
    }
  }

  const status = input.status ?? "PAID";

  // 优惠券
  let couponCents = 0;
  let couponId: string | null = null;
  if (input.member && !input.couponDisabled && status === "PAID" && baseCents > 0 && chance(0.45)) {
    const usable = input.member.coupons.find(
      (c) => c.issuedAt <= d && d <= c.expiresAt && c.thresholdCents <= baseCents
    );
    if (usable) {
      couponCents =
        usable.type === "FIXED_AMOUNT"
          ? Math.min(usable.valueCents, baseCents - 1)
          : Math.min(Math.round((baseCents * usable.valueCents) / 100), baseCents - 1);
      couponId = usable.couponId;
      const row = getRow("coupon", usable.couponId);
      if (row) {
        row["status"] = "USED";
        row["orderId"] = orderId;
        row["usedAt"] = d;
      }
      input.member.coupons.splice(input.member.coupons.indexOf(usable), 1);
    }
  }

  // 抹零：尾数 1~50 分，12% 概率
  const waiveCents = chance(0.12) && baseCents - couponCents > 100 ? randInt(1, 50) : 0;
  const payableCents = baseCents - couponCents - waiveCents;

  const row: Record<string, unknown> = {
    id: orderId,
    orderNo,
    memberId: input.member?.id ?? null,
    staffId: input.staffId,
    status,
    totalAmount: toYuan(totalCents),
    discountAmount: toYuan(totalCents - baseCents + couponCents),
    waiveAmount: toYuan(waiveCents),
    actualAmount: toYuan(payableCents),
    balanceAmount: 0,
    refundedAmount: 0,
    couponId,
    remark: input.remark ?? (lines.some((l) => l.kind === "PACKAGE_REDEMPTION") ? "含套餐核销" : null),
    receiptSnapshot: null,
    createdAt: d,
    updatedAt: d,
  };
  add("order", row);
  orderRowById.set(orderId, row);

  // 行级实付分摊
  const paidAlloc = allocateCents(payableCents, subtotalCents);

  // 余额支付
  let balancePayCents = 0;
  let principalUsed = 0;
  let giftUsed = 0;
  if (status === "PAID" && input.member && !input.balanceDisabled && payableCents > 0) {
    const bal = input.member.principal + input.member.gift;
    const wantFull = bal >= payableCents && chance(0.4);
    const wantPart = bal < payableCents || chance(0.15);
    if (wantFull) balancePayCents = payableCents;
    else if (wantPart) balancePayCents = Math.min(bal, Math.round(payableCents * (0.3 + rnd() * 0.4)));
    if (balancePayCents > 0) {
      principalUsed = Math.min(input.member.principal, balancePayCents);
      giftUsed = balancePayCents - principalUsed;
      input.member.principal -= principalUsed;
      input.member.gift -= giftUsed;
      giftUsedByOrder.set(orderId, giftUsed);
      add("balanceLog", {
        id: genId("blg"),
        memberId: input.member.id,
        type: "CONSUME",
        amount: -principalUsed,
        giftAmount: -giftUsed,
        balanceAfter: input.member.principal + input.member.gift,
        orderId,
        staffId: input.staffId,
        remark: lines.some((l) => l.kind === "BOARDING_FEE") ? "寄养结算扣储值" : "消费扣储值",
        createdAt: d,
      });
    }
  }

  // 支付记录
  if (status === "PAID") {
    const depositCents = Math.min(input.depositCents ?? 0, payableCents - balancePayCents);
    const externalCents = payableCents - balancePayCents - depositCents;
    const payments: Array<{ method: string; cents: number }> = [];
    if (balancePayCents > 0) payments.push({ method: "BALANCE", cents: balancePayCents });
    if (depositCents > 0) payments.push({ method: "DEPOSIT", cents: depositCents });
    if (externalCents > 0) {
      if (chance(0.72)) {
        payments.push({ method: pickW(["WECHAT", "ALIPAY", "CASH"], [5, 3, 2]), cents: externalCents });
      } else {
        const a = Math.round(externalCents * (0.3 + rnd() * 0.4));
        payments.push({ method: pick(["WECHAT", "ALIPAY"]), cents: a });
        payments.push({ method: pick(["WECHAT", "CASH", "ALIPAY"]), cents: externalCents - a });
      }
    }
    for (const p of payments) {
      add("paymentRecord", {
        id: genId("pay"),
        orderId,
        method: p.method,
        amount: toYuan(p.cents),
        status: "SUCCESS",
      });
    }
    row["balanceAmount"] = toYuan(balancePayCents);
  }

  // 订单行
  lines.forEach((l, i) => {
    const itemId = genId("oi");
    const redeem = l.kind === "PACKAGE_REDEMPTION";
    add("orderItem", {
      id: itemId,
      orderId,
      kind: l.kind,
      name: l.name,
      redeemKind: redeem ? l.redeemKind : null,
      serviceId: l.serviceId ?? null,
      productId: l.productId ?? null,
      packageId: l.packageId ? packageRowByState.get(l.packageId) ?? l.packageId : null,
      packageTypeId: l.packageTypeId ?? null,
      skuId: l.skuId ?? null,
      skuName: null,
      staffId: l.staffId ?? null,
      quantity: l.qty,
      unitPrice: toYuan(l.unitCents),
      subtotal: toYuan(subtotalCents[i]!),
      costPrice: l.costPrice ?? null,
      paidAmount: toYuan(paidAlloc[i]!),
      refundedAmount: 0,
      refundedQuantity: 0,
      commissionType: l.commission ? l.commission.commissionType : null,
      commissionRate: l.commission?.commissionRate ?? null,
      commissionFixed: l.commission?.commissionFixed ?? null,
    });
    itemRowById.set(itemId, { id: itemId, orderId, qty: l.qty, paidCents: paidAlloc[i]!, refundedCents: 0, refundedQty: 0, kind: l.kind, productId: l.productId, skuId: l.skuId, quantity: l.qty, packageId: l.packageId });
    if (l.commission) {
      commissionRaw.push({ ...l.commission, orderItemId: itemId, orderNo, quantity: l.qty });
    }
  });

  // 商品出库
  if (status === "PAID") {
    lines.forEach((l) => {
      if (l.kind !== "PRODUCT" || !l.productId) return;
      const p = catalog.products.find((x) => x.id === l.productId)!;
      deductStock(p, l.skuId ?? null, l.qty);
      add("stockLog", {
        id: genId("slg"),
        productId: p.id,
        skuId: l.skuId ?? null,
        type: "SALE_OUT",
        quantity: -l.qty,
        balanceAfter: l.skuId ? p.skus.find((s) => s.id === l.skuId)!.stock : p.skus.length > 0 ? p.skus.reduce((s, k) => s + k.stock, 0) : p.stock,
        orderId,
        batchId: null,
        remark: null,
        createdAt: d,
      });
    });
  }

  // 套餐购买 → 已售套餐
  if (status === "PAID") {
    for (const l of lines) {
      if (l.kind !== "PACKAGE" || !l.packageTypeId || !input.member) continue;
      const pt = catalog.pkgTypes.find((t) => t.id === l.packageTypeId)!;
      for (let k = 0; k < l.qty; k++) {
        const st = {
          id: genId("pkg"),
          typeId: pt.id,
          memberId: input.member.id,
          purchasedAt: d,
          expiresAt: new Date(new Date(d).setMonth(d.getMonth() + pt.validMonths)),
          remaining: {} as Record<string, number>,
          refIds: {} as Record<string, string | undefined>,
          status: "ACTIVE" as const,
        };
        for (const it of pt.items) {
          const kind = it.kind;
          st.remaining[kind] = (st.remaining[kind] ?? 0) + it.quantity;
          st.refIds[kind] = it.kind === "SERVICE" ? it.serviceId : it.productId;
        }
        pkgStates.push(st);
        const rowId = genId("pkg_row");
        packageRowByState.set(st.id, rowId);
        add("package", {
          id: rowId,
          packageTypeId: pt.id,
          memberId: input.member.id,
          orderId,
          purchasedAt: d,
          expiresAt: st.expiresAt,
          status: "ACTIVE",
          createdAt: d,
          updatedAt: d,
        });
      }
    }
    // 套餐核销 → PackageRedemption
    lines.forEach((l, i) => {
      if (l.kind !== "PACKAGE_REDEMPTION" || !l.packageId) return;
      const st = pkgStates.find((x) => x.id === l.packageId)!;
      const item = rowsOrderItem(orderId, i);
      add("packageRedemption", {
        id: genId("prd"),
        packageId: packageRowByState.get(st.id)!,
        orderItemId: item,
        quantity: l.qty,
        createdAt: d,
      });
      const kind = l.redeemKind === "PRODUCT" ? "PRODUCT" : "SERVICE";
      st.remaining[kind] = (st.remaining[kind] ?? 0) - l.qty;
      if (Object.values(st.remaining).every((v) => v <= 0)) st.status = "USED_UP";
    });
  }

  // 退款排期（已完成订单，1% 概率，排除核销/寄养行）
  if (status === "PAID" && payableCents > 0 && d.getTime() < Date.now() - 36 * 3600 * 1000) {
    const refundable = lines.every((l) => l.kind !== "PACKAGE_REDEMPTION" && l.kind !== "BOARDING_FEE");
    if (refundable && chance(0.011)) {
      const kind: "FULL" | "PARTIAL" = chance(0.42) ? "FULL" : "PARTIAL";
      const rd = addDays(d, randInt(1, 14));
      const key = datePart(rd);
      if (!refundSchedule.has(key)) refundSchedule.set(key, []);
      (refundSchedule.get(key) as Array<{ orderId: string; kind: "FULL" | "PARTIAL" }>).push({ orderId, kind });
    }
  }

  if (status === "PAID") recordMonthRevenue(d, payableCents);
  return { orderId, orderNo };
}

function rowsOrderItem(orderId: string, lineIdx: number): string {
  const list = get<Array<Record<string, unknown>>>("orderItem").filter((r) => r["orderId"] === orderId);
  const row = list[lineIdx];
  return (row?.["id"] as string) ?? "";
}
function getRow(table: string, id: string): Record<string, unknown> | undefined {
  return get<Array<Record<string, unknown>>>(table).find((r) => r["id"] === id);
}

// ============ 随机购物车 ============
export function randomCart(d: Date, member: MemberState | null): { lines: LineDraft[]; staffId: string | null } {
  const staffs = staffAvailableAt(d);
  const staffId = staffs.length > 0 && chance(0.85) ? pick(staffs).id : null;
  const benefit = member ? memberBenefitAt(member, d) : { service: 1, product: 1 };
  const lines: LineDraft[] = [];

  const svcCount = pickW([0, 1, 2], [28, 52, 20]);
  const svcPool = servicesOnSaleAt(d);
  const svcWeights = svcPool.map((s) => weightForPrice(s.price));
  for (let i = 0; i < svcCount; i++) {
    const s = pickW(svcPool, svcWeights);
    lines.push({
      kind: "SERVICE",
      name: s.name,
      qty: chance(0.85) ? 1 : 2,
      unitCents: toCents(s.price),
      discountRate: benefit.service,
      serviceId: s.id,
      staffId,
      commission: {
        orderItemId: "", orderNo: "", occurredAt: d, staffId: staffId ?? "",
        serviceName: s.name, quantity: 1, unitPrice: s.price, paidCents: 0,
        commissionType: s.commissionType, commissionRate: s.commissionRate, commissionFixed: s.commissionFixed,
      },
    });
  }

  const prodCount = pickW([0, 1, 2, 3], [42, 34, 17, 7]);
  const prodPool = productsOnSaleAt();
  const prodWeights = prodPool.map((p) => p.popularity);
  for (let i = 0; i < prodCount; i++) {
    const p = pickW(prodPool, prodWeights);
    const useSku = p.skus.length > 0;
    const sku = useSku ? pick(p.skus) : null;
    const qty = pickW([1, 2, 3], [70, 22, 8]);
    lines.push({
      kind: "PRODUCT",
      name: useSku ? `${p.name}（${sku!.name}）` : p.name,
      qty,
      unitCents: toCents(useSku ? sku!.retailPrice : p.retailPrice),
      discountRate: benefit.product,
      productId: p.id,
      skuId: sku?.id ?? null,
      costPrice: useSku ? sku!.costPrice : p.costPrice,
    });
  }

  // 套餐购买（需会员）
  if (member && chance(0.06)) {
    const pool = pkgTypesOnSaleAt(d);
    if (pool.length > 0) {
      const pt = pick(pool);
      lines.push({
        kind: "PACKAGE",
        name: pt.name,
        qty: 1,
        unitCents: toCents(pt.price),
        discountRate: 1,
        packageTypeId: pt.id,
        packageName: pt.name,
      });
    }
  }

  // 套餐核销（需会员且有可用套餐；优先核销剩余次数最少的卡，尽快核完）
  if (member && chance(0.35)) {
    const usable = pkgStates.filter(
      (s) => s.memberId === member.id && s.status === "ACTIVE" && s.expiresAt > d &&
        Object.values(s.remaining).some((v) => v > 0)
    );
    if (usable.length > 0) {
      const st = [...usable].sort(
        (a, b) =>
          Object.values(a.remaining).reduce((x, v) => x + v, 0) -
          Object.values(b.remaining).reduce((x, v) => x + v, 0)
      )[0]!;
      const kind = (Object.entries(st.remaining).find(([, v]) => v > 0)?.[0] ?? "SERVICE") as "SERVICE" | "PRODUCT";
      if (kind === "SERVICE") {
        const svc = catalog.services.find((s) => s.id === st.refIds.SERVICE);
        if (svc) {
          lines.push({
            kind: "PACKAGE_REDEMPTION", name: `套餐核销 · ${svc.name}`, qty: 1,
            unitCents: 0, discountRate: 1, packageId: st.id, redeemKind: "SERVICE",
            serviceId: svc.id,
          });
        }
      } else {
        const prod = catalog.products.find((p) => p.id === st.refIds.PRODUCT);
        if (prod) {
          lines.push({
            kind: "PACKAGE_REDEMPTION", name: `套餐核销 · ${prod.name}`, qty: 1,
            unitCents: 0, discountRate: 1, packageId: st.id, redeemKind: "PRODUCT",
            productId: prod.id,
          });
        }
      }
    }
  }

  if (lines.length === 0) {
    const s = pickW(svcPool, svcWeights);
    lines.push({
      kind: "SERVICE", name: s.name, qty: 1, unitCents: toCents(s.price), discountRate: benefit.service,
      serviceId: s.id, staffId,
      commission: {
        orderItemId: "", orderNo: "", occurredAt: d, staffId: staffId ?? "",
        serviceName: s.name, quantity: 1, unitPrice: s.price, paidCents: 0,
        commissionType: s.commissionType, commissionRate: s.commissionRate, commissionFixed: s.commissionFixed,
      },
    });
  }
  return { lines, staffId };
}

// ============ 充值 ============
export function processRecharge(m: MemberState, ev: { date: Date; principal: number; gift: number }) {
  m.principal += ev.principal;
  m.gift += ev.gift;
  m.lastRechargeAt = ev.date;
  // 等级：单笔本金达标
  const p = ev.principal;
  let level = "NORMAL";
  let expires: Date | null = null;
  if (p >= 1000000) { level = "BLACK_GOLD"; }
  else if (p >= 500000) { level = "PLATINUM"; }
  else if (p >= 200000) { level = "GOLD"; }
  else if (p >= 50000) { level = "SILVER"; }
  if (level !== "NORMAL") {
    const base = m.memberExpiresAt && m.memberExpiresAt > ev.date ? m.memberExpiresAt : ev.date;
    expires = new Date(base);
    expires.setMonth(expires.getMonth() + 12);
    m.memberExpiresAt = expires;
    const rank = ["NORMAL", "SILVER", "GOLD", "PLATINUM", "BLACK_GOLD"];
    if (rank.indexOf(level) > rank.indexOf(m.level)) m.level = level;
  }
  add("balanceLog", {
    id: genId("blg"),
    memberId: m.id,
    type: "RECHARGE",
    amount: ev.principal,
    giftAmount: ev.gift,
    balanceAfter: m.principal + m.gift,
    orderId: null,
    staffId: null,
    remark: `储值 ${toYuan(ev.principal)} 元${ev.gift > 0 ? `（赠 ${toYuan(ev.gift)} 元）` : ""}`,
    createdAt: ev.date,
  });
}

// ============ 退款 ============
export function processRefunds(d: Date) {
  // 退款流水统一放在当天末尾（21 点后），避免与当日销售流水时间交错
  const at = atHour(d, 21, randInt(0, 59));
  const list = refundSchedule.get(datePart(d));
  if (!list || list.length === 0) return;
  const staffs = staffAvailableAt(d);
  for (const { orderId, kind } of list) {
    const row = orderRowById.get(orderId);
    if (!row || row["status"] !== "PAID") continue;
    const memberId = row["memberId"] as string | null;
    const member = memberId ? members.find((m) => m.id === memberId) : null;
    const items = get<Array<Record<string, unknown>>>("orderItem").filter((r) => r["orderId"] === orderId);
    const actualCents = toCents(row["actualAmount"] as number);
    const refundedSoFar = toCents(row["refundedAmount"] as number);
    const refundableCents = actualCents - refundedSoFar;
    if (refundableCents <= 0) continue;

    const refundId = genId("ref");
    const reason = pick(["客户不喜欢/效果不满意", "商品买错了", "临时有事取消", "宠物不适应", "价格原因协商退款"]);
    let refundCents = 0;
    const detailRows: Array<{ itemId: string; name: string; qty: number; amount: number }> = [];

    if (kind === "FULL") {
      refundCents = refundableCents;
      for (const it of items) {
        const meta = itemRowById.get(it["id"] as string)!;
        const paidCents = meta["paidCents"] as number;
        const qty = meta["quantity"] as number;
        if (paidCents <= 0 || qty <= 0) continue;
        detailRows.push({ itemId: it["id"] as string, name: (it["name"] as string) ?? "", qty, amount: paidCents });
        it["refundedQuantity"] = qty;
        it["refundedAmount"] = toYuan(paidCents);
        meta["refundedCents"] = paidCents;
        meta["refundedQty"] = qty;
        // 商品回库
        if (it["kind"] === "PRODUCT" && it["productId"]) {
          const p = catalog.products.find((x) => x.id === it["productId"])!;
          returnStock(p, (it["skuId"] as string | null) ?? null, qty);
          // 批次商品回库计入最新批次，保持批次合计=库存
          if (p.batchTracked && p.batches.length > 0) {
            p.batches[p.batches.length - 1]!.quantity += qty;
          }
          add("stockLog", {
            id: genId("slg"), productId: p.id, skuId: it["skuId"] ?? null, type: "RETURN_IN",
            quantity: qty,
            balanceAfter: it["skuId"] ? p.skus.find((s) => s.id === it["skuId"])!.stock : p.skus.length > 0 ? p.skus.reduce((s, k) => s + k.stock, 0) : p.stock,
            orderId, batchId: null, remark: "订单退款回库", createdAt: at,
          });
        }
        // 套餐购买退款 → 套餐作废
        if (it["kind"] === "PACKAGE") {
          const pkgRowId = it["id"] as string;
          for (const st of pkgStates) {
            if (packageRowByState.get(st.id) && rowsPkgOrderId(packageRowByState.get(st.id)!) === orderId) {
              st.status = "CANCELLED";
              const pr = getRow("package", packageRowByState.get(st.id)!);
              if (pr) { pr["status"] = "CANCELLED"; pr["updatedAt"] = d; }
            }
          }
          void pkgRowId;
        }
      }
      row["status"] = "REFUNDED";
    } else {
      // 部分退款：整行退（挑一条可退行）
      const candidates = items.filter((it) => {
        const meta = itemRowById.get(it["id"] as string)!;
        return (meta["paidCents"] as number) - (meta["refundedCents"] as number) > 0 && it["kind"] !== "PACKAGE_REDEMPTION";
      });
      if (candidates.length === 0) continue;
      const it = pick(candidates);
      const meta = itemRowById.get(it["id"] as string)!;
      const itemRefund = (meta["paidCents"] as number) - (meta["refundedCents"] as number);
      const qty = Math.max(1, (meta["quantity"] as number) - (meta["refundedQty"] as number));
      refundCents = itemRefund;
      detailRows.push({ itemId: it["id"] as string, name: (it["name"] as string) ?? "", qty, amount: itemRefund });
      it["refundedQuantity"] = qty;
      it["refundedAmount"] = toYuan(meta["paidCents"] as number);
      meta["refundedCents"] = meta["paidCents"];
      meta["refundedQty"] = qty;
      if (it["kind"] === "PRODUCT" && it["productId"]) {
        const p = catalog.products.find((x) => x.id === it["productId"])!;
        returnStock(p, (it["skuId"] as string | null) ?? null, qty);
        if (p.batchTracked && p.batches.length > 0) {
          p.batches[p.batches.length - 1]!.quantity += qty;
        }
        add("stockLog", {
          id: genId("slg"), productId: p.id, skuId: it["skuId"] ?? null, type: "RETURN_IN",
          quantity: qty,
          balanceAfter: it["skuId"] ? p.skus.find((s) => s.id === it["skuId"])!.stock : p.skus.length > 0 ? p.skus.reduce((s, k) => s + k.stock, 0) : p.stock,
          orderId, batchId: null, remark: "订单退款回库", createdAt: at,
        });
      }
      if (it["kind"] === "PACKAGE") {
        for (const st of pkgStates) {
          if (rowsPkgOrderId(packageRowByState.get(st.id)!) === orderId) {
            st.status = "CANCELLED";
            const pr = getRow("package", packageRowByState.get(st.id)!);
            if (pr) { pr["status"] = "CANCELLED"; pr["updatedAt"] = d; }
          }
        }
      }
    }

    if (refundCents <= 0) continue;
    const balanceRefundCents = Math.min(refundCents, toCents(row["balanceAmount"] as number));
    const externalRefundCents = refundCents - balanceRefundCents;
    add("refundRecord", {
      id: refundId,
      orderId,
      staffId: staffs.length > 0 ? pick(staffs).id : null,
      amount: toYuan(refundCents),
      balanceRefundAmount: toYuan(balanceRefundCents),
      externalRefundAmount: toYuan(externalRefundCents),
      reason,
      createdAt: at,
    });
    for (const dt of detailRows) {
      add("refundItem", {
        id: genId("rfi"),
        refundId,
        orderItemId: dt.itemId,
        name: dt.name,
        quantity: dt.qty,
        amount: toYuan(dt.amount),
      });
    }
    // 余额回补（本金 + 赠送金按本单消耗比例回补）
    if (member && balanceRefundCents > 0) {
      const giftBack = Math.min(giftUsedByOrder.get(orderId) ?? 0, balanceRefundCents);
      const principalBack = balanceRefundCents - giftBack;
      member.principal += principalBack;
      member.gift += giftBack;
      add("balanceLog", {
        id: genId("blg"),
        memberId: member.id,
        type: "ORDER_REFUND",
        amount: principalBack,
        giftAmount: giftBack,
        balanceAfter: member.principal + member.gift,
        orderId,
        staffId: null,
        remark: "订单退款回补储值",
        createdAt: at,
      });
    }
    row["refundedAmount"] = toYuan(toCents(row["refundedAmount"] as number) + refundCents);
    row["updatedAt"] = d;
  }
}
function rowsPkgOrderId(pkgRowId: string): string | null {
  const pr = getRow("package", pkgRowId);
  return (pr?.["orderId"] as string | null) ?? null;
}

// ============ 优惠券发行 ============
export function issueCoupons(d: Date) {
  const active = couponTemplates.filter((t) => t.startAt <= d && d <= t.endAt && t.status === "ON_SALE");
  if (active.length === 0) return;
  const n = randInt(4, 7);
  for (let i = 0; i < n; i++) {
    const m = pickMemberAt(d);
    if (!m) continue;
    const tpl = pick(active);
    const couponId = genId("cpn");
    add("coupon", {
      id: couponId,
      templateId: tpl.id,
      code: nextCouponCode(),
      memberId: m.id,
      status: "AVAILABLE",
      orderId: null,
      issuedAt: d,
      usedAt: null,
      expiresAt: tpl.endAt,
    });
    m.coupons.push({
      couponId,
      thresholdCents: toCents(tpl.threshold),
      type: tpl.type,
      valueCents: toCents(tpl.value),
      issuedAt: d,
      expiresAt: tpl.endAt,
    });
  }
}

// ============ 商品库存补货（月度）============
const purchaseCostByMonth = new Map<string, number>();
export function monthlyRestock(d: Date) {
  const soldRecently = new Map<string, number>();
  const monthAgo = addDays(d, -30);
  for (const log of get<Array<Record<string, unknown>>>("stockLog")) {
    const at = log["createdAt"] as Date;
    if (at >= monthAgo && at <= d && log["type"] === "SALE_OUT") {
      const pid = log["productId"] as string;
      soldRecently.set(pid, (soldRecently.get(pid) ?? 0) - (log["quantity"] as number));
    }
  }
  for (const p of catalog.products) {
    if (p.skus.length > 0) {
      for (const sku of p.skus) {
        const need = Math.max(8, Math.round((soldRecently.get(p.id) ?? 4) / Math.max(1, p.skus.length) * 1.6) + 6);
        if (sku.stock < need) {
          const qty = need - sku.stock + randInt(4, 12);
          sku.stock += qty;
          add("stockLog", {
            id: genId("slg"), productId: p.id, skuId: sku.id, type: "PURCHASE_IN",
            quantity: qty, balanceAfter: sku.stock, orderId: null, batchId: null,
            remark: "月度补货", createdAt: d,
          });
          const key = datePart(d).slice(0, 6);
          purchaseCostByMonth.set(key, (purchaseCostByMonth.get(key) ?? 0) + qty * sku.costPrice * 100);
        }
      }
    } else {
      const need = Math.max(10, Math.round((soldRecently.get(p.id) ?? 5) * 1.7) + 8);
      if (p.stock < need) {
        const qty = need - p.stock + randInt(5, 15);
        purchaseIn(p, null, qty, d, null, null);
        const cost = qty * p.costPrice * 100;
        const key = datePart(d).slice(0, 6);
        purchaseCostByMonth.set(key, (purchaseCostByMonth.get(key) ?? 0) + cost);
      }
    }
  }
  // 低频破损
  if (chance(0.2)) {
    const p = pick(catalog.products.filter((x) => totalStockOf(x) > 5));
    if (p) {
      const qty = randInt(1, 2);
      deductStock(p, null, qty);
      add("stockLog", {
        id: genId("slg"), productId: p.id, skuId: null, type: "WASTAGE",
        quantity: -qty,
        balanceAfter: p.skus.length > 0 ? p.skus.reduce((s, k) => s + k.stock, 0) : p.stock,
        orderId: null, batchId: null, remark: pick(["运输破损", "临期报废", "样品损耗"]),
        createdAt: d,
      });
    }
  }
}
function totalStockOf(p: { skus: { stock: number }[]; stock: number }): number {
  return p.skus.length > 0 ? p.skus.reduce((s, k) => s + k.stock, 0) : p.stock;
}
export function getPurchaseCost(monthKey: string): number {
  return purchaseCostByMonth.get(monthKey) ?? 0;
}

export { couponTemplates as couponTemplateDefs, cardRefundedMembers, refundSchedule };
export function markCardRefunded(memberId: string) {
  cardRefundedMembers.add(memberId);
}
export function orderRows() {
  return orderRowById;
}
export function itemRows() {
  return itemRowById;
}
