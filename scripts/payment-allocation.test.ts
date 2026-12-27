// 收银台支付方式互斥分配单元测试（零依赖，tsx 直跑）。
//
// 跑法：npx tsx scripts/payment-allocation.test.ts
//
// 回归场景：应收 80，微信已输入 2，支付宝输入 80 时上限应为 78，
// 且不得挤占微信（v0.2.0 曾因「溢出从其他方式依次扣减」把微信清成 0）。

import {
  paymentCapCents,
  setPaymentAmount,
  type PaymentEntryLike,
} from "@/lib/payment-allocation";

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

function sum(payments: ReadonlyArray<PaymentEntryLike>): number {
  return payments.reduce((s, p) => s + p.cents, 0);
}

type Method = "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
const settled = 8000; // ¥80.00

console.log("收银台支付方式互斥分配测试");

check("互斥上限：应收 80、微信 2 时支付宝上限为 78", () => {
  const payments: PaymentEntryLike<Method>[] = [{ method: "WECHAT", cents: 200 }];
  eq(paymentCapCents(settled, payments, "ALIPAY"), 7800);
  eq(paymentCapCents(settled, payments, "WECHAT"), 8000, "自身上限应含自身已分配");
});

check("回归：支付宝输入 80 被截断为 78，微信保持 2", () => {
  const before: PaymentEntryLike<Method>[] = [{ method: "WECHAT", cents: 200 }];
  const after = setPaymentAmount(settled, before, "ALIPAY", 8000);
  eq(after.find((p) => p.method === "WECHAT")?.cents, 200, "微信不应被挤占");
  eq(after.find((p) => p.method === "ALIPAY")?.cents, 7800, "支付宝应截断到 78");
  eq(sum(after), settled, "组合总额应等于应收");
  eq(sum(before), 200, "不得修改入参");
});

check("清空某一方式时不改动其他方式；清空后额度释放", () => {
  const full: PaymentEntryLike<Method>[] = [
    { method: "WECHAT", cents: 200 },
    { method: "ALIPAY", cents: 7800 },
  ];
  const cleared = setPaymentAmount(settled, full, "WECHAT", 0);
  eq(cleared.length, 1);
  eq(cleared[0].cents, 7800, "清空微信不应影响支付宝");
  eq(paymentCapCents(settled, cleared, "ALIPAY"), settled, "释放后可填满应收");
  const refilled = setPaymentAmount(settled, cleared, "ALIPAY", 8000);
  eq(refilled.find((p) => p.method === "ALIPAY")?.cents, 8000);
  eq(sum(refilled), settled);
});

check("余额全额按钮遵循互斥上限，不挤占已满的其他方式", () => {
  const payments: PaymentEntryLike<Method>[] = [
    { method: "WECHAT", cents: 200 },
    { method: "ALIPAY", cents: 7800 },
  ];
  const balanceAvailable = 10000;
  const next = setPaymentAmount(
    settled,
    payments,
    "BALANCE",
    Math.min(balanceAvailable, paymentCapCents(settled, payments, "BALANCE"))
  );
  eq(next.length, 2, "无剩余额度时不应新增余额行");
  eq(sum(next), settled);
});

check("非法与负数输入收敛为 0，不产生负金额", () => {
  const payments: PaymentEntryLike<Method>[] = [{ method: "WECHAT", cents: 200 }];
  eq(sum(setPaymentAmount(settled, payments, "ALIPAY", -100)), 200);
  eq(sum(setPaymentAmount(settled, payments, "ALIPAY", Number.NaN)), 200);
  eq(sum(setPaymentAmount(settled, payments, "ALIPAY", Number.POSITIVE_INFINITY)), 200);
});

check("多方式组合时上限为应收减去其余所有方式之和", () => {
  const payments: PaymentEntryLike<Method>[] = [
    { method: "WECHAT", cents: 200 },
    { method: "CASH", cents: 300 },
  ];
  eq(paymentCapCents(settled, payments, "ALIPAY"), 7500);
  const after = setPaymentAmount(settled, payments, "ALIPAY", 8000);
  eq(after.find((p) => p.method === "WECHAT")?.cents, 200);
  eq(after.find((p) => p.method === "CASH")?.cents, 300);
  eq(after.find((p) => p.method === "ALIPAY")?.cents, 7500);
  eq(sum(after), settled);
});

console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
