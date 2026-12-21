// 员工提成口径单元测试（零依赖，tsx 直跑）。
//
// 跑法：npx tsx scripts/commission.test.ts
//
// 覆盖范围：设计文档 `docs/plans/员工提成计算页设计方案.md` §5.1 的每一条口径，
// 重点验证 C-01~C-06 六处历史缺陷的修复效果，以及「合计闭合」不变式。
//
// 说明：内核只做「有效条目」判定（有效数量 > 0），
// 「有效订单」（status=PAID 且未全额退款）由数据层在查库时过滤，
// 因此本文件以「已过滤后的来源行」为输入来验证内核口径。

import {
  computeCommission,
  resolveCommissionRule,
  UNASSIGNED_STAFF_NAME,
  type CommissionRule,
  type CommissionSourceItem,
} from "@/lib/commission";

// ============ 迷你断言框架 ============

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
  }
}

function eq<T>(actual: T, expected: T, label = ""): void {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
  }
}

function close(actual: number, expected: number, label = ""): void {
  if (Math.abs(actual - expected) > 1e-6) {
    throw new Error(`${label} 期望 ${expected}，实际 ${actual}`);
  }
}

// ============ 构造器 ============

const PERCENT_30: CommissionRule = { type: "PERCENT", rate: 30, fixed: null };
const PERCENT_20: CommissionRule = { type: "PERCENT", rate: 20, fixed: null };
const FIXED_5: CommissionRule = { type: "FIXED", rate: null, fixed: 5 };

let seq = 0;

type SourceOverrides = Partial<CommissionSourceItem>;

function item(overrides: SourceOverrides = {}): CommissionSourceItem {
  seq += 1;
  return {
    orderItemId: `oi-${seq}`,
    orderId: overrides.orderId ?? `o-${seq}`,
    orderNo: overrides.orderNo ?? `ORD${seq}`,
    occurredAt: "2026-12-01T10:00:00.000Z",
    memberName: "李先生",
    kind: "SERVICE",
    quantity: 1,
    refundedQuantity: 0,
    unitPrice: 100,
    paidAmount: 100,
    refundedAmount: 0,
    itemStaffId: null,
    itemStaffName: null,
    orderStaffId: null,
    orderStaffName: null,
    serviceName: "基础洗浴（小型犬）",
    snapshot: PERCENT_30,
    current: PERCENT_30,
    ...overrides,
  };
}

// ============ C-01 百分比率按实收净额计提 ============

check("C-01 打折订单按实收净额计提，而非折前小计", () => {
  // 小计 100，整单打 8 折 → 行级实付 80；服务提成比例 30%
  // 旧口径：100 × 30% = 30 元；新口径：80 × 30% = 24 元
  const rows = [item({ unitPrice: 100, paidAmount: 80, snapshot: PERCENT_30 })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 24, "提成合计");
  eq(r.details[0].revenue, 80, "实收净额");
});

check("C-01 PERCENT 百分数单位为百分数数值（30 = 30%）", () => {
  const rows = [item({ paidAmount: 100, snapshot: PERCENT_30 })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 30, "100 元 × 30%");
  const rows20 = [item({ paidAmount: 100, snapshot: PERCENT_20 })];
  eq(computeCommission(rows20).totals.commission, 20, "100 元 × 20%");
});

check("C-01 部分退款后按净额计提", () => {
  // 实付 100，已退 30 → 净额 70 → 70 × 30% = 21
  const rows = [
    item({
      quantity: 2,
      refundedQuantity: 1,
      paidAmount: 100,
      refundedAmount: 30,
      snapshot: PERCENT_30,
    }),
  ];
  const r = computeCommission(rows);
  eq(r.totals.commission, 21, "退款后提成");
  eq(r.details[0].revenue, 70, "退款后净额");
  eq(r.details[0].effectiveQuantity, 1, "有效数量");
});

// ============ C-02 全额退款订单不计提 ============

check("C-02 有效数量归零的条目不计提成", () => {
  // 整单已退：数量全退 → 有效数量 0 → 不计提成
  const rows = [
    item({ quantity: 1, refundedQuantity: 1, paidAmount: 100, refundedAmount: 100 }),
  ];
  const r = computeCommission(rows);
  eq(r.totals.commission, 0, "全额退款提成");
  eq(r.details.length, 0, "全额退款不产生明细");
  eq(r.totals.serviceCount, 0, "全额退款不计单数");
});

// ============ C-03 合计闭合（含未归属） ============

check("C-03 提成合计 = Σ员工行 + 未归属行，口径闭合", () => {
  const rows = [
    item({ itemStaffId: "s1", itemStaffName: "陈晓", paidAmount: 100 }),
    item({ itemStaffId: "s1", itemStaffName: "陈晓", paidAmount: 200 }),
    item({ itemStaffId: "s2", itemStaffName: "林悦", paidAmount: 100 }),
    item({ paidAmount: 100 }), // 老板自单 → 未归属
  ];
  const r = computeCommission(rows);
  const sumRows = r.byStaff.reduce((s, x) => s + x.commission, 0);
  const sumDetails = r.details.reduce((s, d) => s + d.commission, 0);
  close(sumRows, r.totals.commission, "员工行求和 vs 合计");
  close(sumDetails, r.totals.commission, "明细求和 vs 合计");
  close(sumRows, sumDetails, "员工行求和 vs 明细求和");
  eq(r.totals.commission, 150, "合计提成");
  eq(r.byStaff.length, 3, "行数（2 员工 + 1 未归属）");
});

check("C-03 未归属行单列且计入合计", () => {
  const rows = [item({ paidAmount: 100 })];
  const r = computeCommission(rows);
  const un = r.byStaff.find((x) => x.unassigned);
  eq(r.byStaff.length, 1, "仅未归属一行");
  eq(un?.staffId, null, "未归属无员工 id");
  eq(un?.staffName, UNASSIGNED_STAFF_NAME, "未归属展示名");
  eq(r.totals.commission, 30, "未归属仍计入合计");
  eq(r.totals.staffCount, 0, "未归属不计入参与员工数");
});

// ============ C-04 三级归属 ============

check("C-04 条目级销售员优先", () => {
  const rows = [
    item({ itemStaffId: "s1", itemStaffName: "陈晓", orderStaffId: "s2", orderStaffName: "林悦" }),
  ];
  const r = computeCommission(rows);
  eq(r.details[0].staffId, "s1", "归属条目级");
  eq(r.details[0].attribution, "ITEM", "归属来源");
});

check("C-04 无条目级时回退整单级", () => {
  const rows = [item({ orderStaffId: "s2", orderStaffName: "林悦" })];
  const r = computeCommission(rows);
  eq(r.details[0].staffId, "s2", "归属整单级");
  eq(r.details[0].attribution, "ORDER", "归属来源");
});

check("C-04 混合订单中老板自单条目不被丢弃（逐条判定，不受同单影响）", () => {
  // 旧口径：只要同单有任一条目带销售员，就整单走条目级 → 本条归属丢失
  const rows = [
    item({ orderId: "o-mix", itemStaffId: "s1", itemStaffName: "陈晓", paidAmount: 100 }),
    item({ orderId: "o-mix", paidAmount: 100 }), // 同单另一条：无销售员
  ];
  const r = computeCommission(rows);
  eq(r.details.length, 2, "两条明细都在");
  eq(r.details[1].staffId, null, "第二条归属未归属");
  eq(r.details[1].attribution, "UNASSIGNED", "第二条归属来源");
  eq(r.totals.commission, 60, "两条都计提");
  eq(r.byStaff.length, 2, "员工行 + 未归属行");
});

check("C-04 归属优先级不受同单其它条目影响", () => {
  const rows = [
    item({ orderId: "o-x", paidAmount: 100 }), // 无销售员
    item({ orderId: "o-x", orderStaffId: "s2", orderStaffName: "林悦", paidAmount: 100 }),
  ];
  const r = computeCommission(rows);
  eq(r.details[0].attribution, "UNASSIGNED", "第一条未归属");
  eq(r.details[1].attribution, "ORDER", "第二条回退整单");
});

// ============ C-05 固定金额按有效数量 ============

check("C-05 固定金额按有效数量逐条计", () => {
  const rows = [item({ quantity: 3, paidAmount: 30, snapshot: FIXED_5 })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 15, "3 件 × 5 元");
});

check("C-05 固定金额退款后按剩余数量计", () => {
  const rows = [
    item({ quantity: 3, refundedQuantity: 1, paidAmount: 30, refundedAmount: 10, snapshot: FIXED_5 }),
  ];
  const r = computeCommission(rows);
  eq(r.totals.commission, 10, "剩余 2 件 × 5 元");
  eq(r.details[0].effectiveQuantity, 2, "有效数量");
});

check("C-05 固定金额不随实收变化（与百分比口径区分）", () => {
  // 实付 0（全额优惠）但服务已交付 → 固定提成仍按数量计
  const rows = [item({ quantity: 1, paidAmount: 0, snapshot: FIXED_5 })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 5, "固定提成不受实收影响");
  eq(r.totals.revenue, 0, "实收为 0");
  eq(r.byStaff[0].avgRate, null, "实收为 0 时提成率为 null");
});

// ============ C-06 快照优先 ============

check("C-06 有快照时用快照，服务改率不影响历史订单", () => {
  const rows = [
    item({
      paidAmount: 100,
      snapshot: PERCENT_30, // 成交时快照：30%
      current: PERCENT_20, // 现在服务改成了 20%
    }),
  ];
  const r = computeCommission(rows);
  eq(r.totals.commission, 30, "仍按快照 30% 计算");
  eq(r.details[0].estimated, false, "非估算行");
  eq(r.totals.estimatedCount, 0, "估算计数为 0");
});

check("C-06 无快照时回退当前值并标记估算", () => {
  const rows = [item({ paidAmount: 100, snapshot: null, current: PERCENT_20 })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 20, "按当前值计算");
  eq(r.details[0].estimated, true, "标记估算");
  eq(r.totals.estimatedCount, 1, "估算计数");
  eq(r.totals.noRuleCount, 0, "有规则则不计无规则");
});

check("C-06 快照与当前值都缺失时无规则", () => {
  const rows = [item({ paidAmount: 100, snapshot: null, current: null })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 0, "无规则不计提成");
  eq(r.totals.noRuleCount, 1, "无规则计数");
  eq(r.totals.estimatedCount, 0, "估算与无规则不重叠");
  eq(r.details[0].noRule, true, "明细标记无规则");
});

check("C-06 估算计数与无规则计数互不重叠", () => {
  const rows = [
    item({ paidAmount: 100, snapshot: null, current: PERCENT_30 }), // 估算
    item({ paidAmount: 100, snapshot: null, current: null }), // 无规则
    item({ paidAmount: 100, snapshot: PERCENT_30, current: null }), // 快照
  ];
  const r = computeCommission(rows);
  eq(r.totals.estimatedCount, 1, "估算计数");
  eq(r.totals.noRuleCount, 1, "无规则计数");
});

check("resolveCommissionRule 快照优先于当前值", () => {
  const a = resolveCommissionRule(PERCENT_30, PERCENT_20);
  eq(a.rule?.rate, 30, "用快照");
  eq(a.estimated, false, "非估算");
  const b = resolveCommissionRule(null, PERCENT_20);
  eq(b.rule?.rate, 20, "回退当前值");
  eq(b.estimated, true, "估算");
  const c = resolveCommissionRule(null, null);
  eq(c.rule, null, "无规则");
});

// ============ 边界与不变式 ============

check("边界：非 SERVICE 条目不计提成", () => {
  const rows = [
    item({ kind: "PRODUCT", paidAmount: 100, snapshot: PERCENT_30 }),
    item({ kind: "SERVICE", paidAmount: 100, snapshot: PERCENT_30 }),
  ];
  const r = computeCommission(rows);
  eq(r.totals.commission, 30, "只有服务条目计提");
  eq(r.details.length, 1, "明细只含服务条目");
  eq(r.details[0].kind, "SERVICE", "明细条目类型");
  eq(r.totals.serviceCount, 1, "单数只计服务条目");
});

check("边界：实收为 0 时百分比提成为 0", () => {
  const rows = [item({ paidAmount: 0, snapshot: PERCENT_30 })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 0, "无实收无比例提成");
  eq(r.totals.revenue, 0, "实收合计 0");
});

check("边界：退款额大于实付时净额不为负", () => {
  const rows = [item({ paidAmount: 50, refundedAmount: 80, snapshot: PERCENT_30 })];
  const r = computeCommission(rows);
  eq(r.totals.revenue, 0, "净额夹到 0");
  eq(r.totals.commission, 0, "提成 0");
});

check("不变式：合计 = 明细求和 = 员工行求和（随机组合）", () => {
  const staffIds = [null, "s1", "s2", "s3"];
  const rules = [PERCENT_30, PERCENT_20, FIXED_5, null];
  const rows: CommissionSourceItem[] = [];
  for (let i = 0; i < 200; i += 1) {
    const sid = staffIds[i % staffIds.length];
    const rule = rules[i % rules.length];
    const qty = 1 + (i % 3);
    const refundedQty = i % 4 === 0 ? 1 : 0;
    rows.push(
      item({
        orderId: `o-${i % 17}`,
        quantity: qty,
        refundedQuantity: refundedQty,
        paidAmount: 10 * (1 + (i % 9)),
        refundedAmount: refundedQty ? 5 : 0,
        itemStaffId: sid,
        itemStaffName: sid ? `员工${sid}` : null,
        snapshot: rule,
        current: rule,
      })
    );
  }
  const r = computeCommission(rows);
  const sumRows = r.byStaff.reduce((s, x) => s + x.commission, 0);
  const sumDetails = r.details.reduce((s, d) => s + d.commission, 0);
  close(sumRows, r.totals.commission, "员工行求和 vs 合计");
  close(sumDetails, r.totals.commission, "明细求和 vs 合计");
  const sumRevenueRows = r.byStaff.reduce((s, x) => s + x.revenue, 0);
  close(sumRevenueRows, r.totals.revenue, "实收：员工行求和 vs 合计");
  const sumCountRows = r.byStaff.reduce((s, x) => s + x.serviceCount, 0);
  eq(sumCountRows, r.totals.serviceCount, "单数：员工行求和 vs 合计");
});

check("不变式：合计闭合对 1000 组随机数据成立", () => {
  for (let n = 0; n < 1000; n += 1) {
    const rows: CommissionSourceItem[] = [];
    const count = 1 + (n % 7);
    for (let i = 0; i < count; i += 1) {
      const usePercent = n % 3 === 0;
      const rule: CommissionRule | null = usePercent
        ? { type: "PERCENT", rate: (n % 7) * 5 + i, fixed: null }
        : n % 3 === 1
          ? { type: "FIXED", rate: null, fixed: (n % 5) + 1 }
          : null;
      const qty = 1 + ((n + i) % 4);
      const refundedQty = (n + i) % 5 === 0 ? qty : 0;
      const paid = (n % 13) * 10 + i * 7;
      rows.push(
        item({
          orderId: `o-${n % 11}`,
          quantity: qty,
          refundedQuantity: refundedQty,
          paidAmount: paid,
          refundedAmount: refundedQty ? Math.floor(paid / 2) : 0,
          itemStaffId: i % 2 === 0 ? `s${n % 3}` : null,
          itemStaffName: i % 2 === 0 ? `员工${n % 3}` : null,
          snapshot: rule,
          current: rule,
        })
      );
    }
    const r = computeCommission(rows);
    const sumRows = r.byStaff.reduce((s, x) => s + x.commission, 0);
    const sumDetails = r.details.reduce((s, d) => s + d.commission, 0);
    if (Math.abs(sumRows - r.totals.commission) > 1e-6) {
      throw new Error(`第 ${n} 组：员工行求和 ${sumRows} ≠ 合计 ${r.totals.commission}`);
    }
    if (Math.abs(sumDetails - r.totals.commission) > 1e-6) {
      throw new Error(`第 ${n} 组：明细求和 ${sumDetails} ≠ 合计 ${r.totals.commission}`);
    }
    if (r.totals.commission < 0) throw new Error(`第 ${n} 组：提成合计为负`);
  }
});

check("精度：百分比率按分取整后求和，不产生浮点漂移", () => {
  // 0.1 元 × 30% 会出现浮点误差，验证按分取整
  const rows = [item({ paidAmount: 0.1, snapshot: PERCENT_30 })];
  const r = computeCommission(rows);
  eq(r.totals.commission, 0.03, "0.1 元 × 30% = 0.03 元");
  eq(r.details[0].commission, 0.03, "明细金额");
});

check("精度：累加 100 笔 0.01 元级别金额不漂移", () => {
  const rows = Array.from({ length: 100 }, () =>
    item({ paidAmount: 0.07, snapshot: PERCENT_30 })
  );
  const r = computeCommission(rows);
  // 每笔 0.07 × 30% = 0.021 → 按分取整为 0.02 分？实为 2 分（0.02 元）→ 100 笔 = 2.00 元
  close(r.totals.commission, 2, "100 笔合计");
});

// ============ 输出 ============

console.log(`\n提成口径单测：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  console.log("\n失败用例：");
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log("全部通过 ✓\n");
