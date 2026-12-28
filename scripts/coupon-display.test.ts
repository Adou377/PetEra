// 优惠券优惠文案口径单测（纯函数，tsx 直跑）。
//
// 跑法：npx tsx scripts/coupon-display.test.ts
//
// 验证目标（P0-3）：
//   1) DISCOUNT 的 value 是「减免百分比」，文案必须显示**实付折数**，不得夸大成「value% 折」
//   2) FIXED_AMOUNT 显示减额金额
//   3) 边界值不崩、不出 NaN
//
// 背景：结算口径在 src/lib/ledger.ts 的 quoteOrder —— DISCOUNT 减免 = 原价 × value / 100。
// 历史上收银台按 value/10 拼「折」、营销页按 value% 拼「折」，value=10 时一个显示「1 折」、
// 一个显示「10% 折」，实际都只减 10%（9 折）。文案口径统一收敛到 src/lib/coupon-display.ts。

import {
  couponFactorOf,
  formatCouponBenefit,
  formatCouponFactor,
} from "@/lib/coupon-display";

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}

function eq<T>(actual: T, expected: T, label = ""): void {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
  }
}
function close(actual: number, expected: number, label = ""): void {
  if (Math.abs(actual - expected) > 1e-9) {
    throw new Error(`${label} 期望 ${expected}，实际 ${actual}`);
  }
}

console.log("— 折数换算 —");
check("value=10（减 10%）→ 9 折", () => {
  close(couponFactorOf(10), 9, "折数");
  eq(formatCouponFactor(10), "9", "文案");
});
check("value=20（减 20%）→ 8 折", () => {
  close(couponFactorOf(20), 8, "折数");
  eq(formatCouponFactor(20), "8", "文案");
});
check("value=33（减 33%）→ 6.7 折", () => {
  close(couponFactorOf(33), 6.7, "折数");
  eq(formatCouponFactor(33), "6.7", "文案");
});
check("value=85（减 85%）→ 1.5 折", () => {
  close(couponFactorOf(85), 1.5, "折数");
  eq(formatCouponFactor(85), "1.5", "文案");
});
check("value=1（减 1%）→ 9.9 折（不吞掉小数）", () => {
  eq(formatCouponFactor(1), "9.9", "文案");
});
check("value=99（减 99%）→ 0.1 折", () => {
  eq(formatCouponFactor(99), "0.1", "文案");
});
check("value=0（越界）→ 10 折，不出负数", () => {
  close(couponFactorOf(0), 10, "折数");
});
check("value=100+（越界）→ 折数不为负", () => {
  close(couponFactorOf(150), 0, "折数");
  eq(formatCouponFactor(150), "0", "文案");
});
check("非有限值 → 退化为 10 折，不出 NaN", () => {
  close(couponFactorOf(Number.NaN), 10, "NaN");
  eq(formatCouponFactor(Number.POSITIVE_INFINITY), "10", "Infinity");
  eq(formatCouponFactor(Number.NEGATIVE_INFINITY), "10", "-Infinity");
});

console.log("— 优惠文案 —");
check("DISCOUNT 显示实付折数，不显示 value% 折", () => {
  eq(formatCouponBenefit("DISCOUNT", 10), "9折", "文案");
});
check("DISCOUNT value=10 不得出现「1折」或「10%折」", () => {
  const text = formatCouponBenefit("DISCOUNT", 10);
  if (text.includes("1折") || text.includes("%")) {
    throw new Error(`文案仍夸大优惠：${text}`);
  }
});
check("FIXED_AMOUNT 显示减额金额", () => {
  eq(formatCouponBenefit("FIXED_AMOUNT", 50), "减 ¥50.00", "文案");
});
check("FIXED_AMOUNT 保留两位小数", () => {
  eq(formatCouponBenefit("FIXED_AMOUNT", 12.5), "减 ¥12.50", "文案");
});

console.log(`\n券文案口径单测：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  console.log("\n失败用例：");
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log("全部通过 ✓\n");
