// 单机数据导入的关键汇总指标（纯函数，两端共用同一实现确保对账口径一致）。
// 金额按「分」用 BigInt 累加并序列化为字符串，避免浮点误差导致对账失败。

export type ImportMetrics = {
  memberCount: number;
  petCount: number;
  orderCount: number;
  productCount: number;
  productStockSum: number;
  batchQuantitySum: number;
  packageCount: number;
  couponCount: number;
  boardingCount: number;
  boardingInHouseCount: number;
  stockLogCount: number;
  expenseCount: number;
  orderActualCents: string;
  orderRefundedCents: string;
  paymentCents: string;
  memberBalanceCents: string;
  memberGiftBalanceCents: string;
  balanceLogAmountSum: string;
  expenseCents: string;
};

type Row = Record<string, unknown>;
export type ImportRowsByTable = Record<string, Row[]>;

/** 金额（元，字符串/数字/Decimal）转分；非法格式直接抛错，避免脏数据静默失真 */
export function decimalToCents(value: unknown): bigint {
  if (value === null || value === undefined) return 0n;
  let s = typeof value === "number" ? String(value) : String(value).trim();
  if (!s) return 0n;
  let neg = false;
  if (s.startsWith("-")) {
    neg = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(s)) {
    throw new Error(`金额格式非法：${String(value)}`);
  }
  const [intPart, fracPart = ""] = s.split(".");
  const frac = (fracPart + "00").slice(0, 2);
  let cents = BigInt(intPart || "0") * 100n + BigInt(frac);
  // 第三位小数四舍五入（正常业务金额最多两位小数）
  if (fracPart.length > 2 && Number(fracPart[2]) >= 5) cents += 1n;
  return neg ? -cents : cents;
}

function sumDecimalCents(rows: Row[] | undefined, field: string): bigint {
  let total = 0n;
  for (const row of rows ?? []) total += decimalToCents(row[field]);
  return total;
}

function sumInt(rows: Row[] | undefined, field: string): number {
  let total = 0;
  for (const row of rows ?? []) {
    const n = Number(row[field] ?? 0);
    if (!Number.isFinite(n)) throw new Error(`数值格式非法：${String(row[field])}`);
    total += n;
  }
  return total;
}

export function computeImportMetrics(rowsByTable: ImportRowsByTable): ImportMetrics {
  const t = (name: string): Row[] => rowsByTable[name] ?? [];
  const orderActual = sumDecimalCents(t("Order"), "actualAmount");
  const orderRefunded = sumDecimalCents(t("Order"), "refundedAmount");
  const payment = sumDecimalCents(t("PaymentRecord"), "amount");
  const memberBalance = sumDecimalCents(t("Member"), "balance");
  const memberGift = sumDecimalCents(t("Member"), "giftBalance");
  const balanceLog = sumInt(t("BalanceLog"), "amount");
  const expense = sumDecimalCents(t("Expense"), "amount");
  return {
    memberCount: t("Member").length,
    petCount: t("Pet").length,
    orderCount: t("Order").length,
    productCount: t("Product").length,
    productStockSum: sumInt(t("Product"), "stock"),
    batchQuantitySum: sumInt(t("ProductBatch"), "quantity"),
    packageCount: t("Package").length,
    couponCount: t("Coupon").length,
    boardingCount: t("Boarding").length,
    boardingInHouseCount: t("Boarding").filter((r) => r.status === "CHECKED_IN").length,
    stockLogCount: t("StockLog").length,
    expenseCount: t("Expense").length,
    orderActualCents: orderActual.toString(),
    orderRefundedCents: orderRefunded.toString(),
    paymentCents: payment.toString(),
    memberBalanceCents: memberBalance.toString(),
    memberGiftBalanceCents: memberGift.toString(),
    balanceLogAmountSum: balanceLog.toString(),
    expenseCents: expense.toString(),
  };
}
