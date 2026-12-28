// 优惠券优惠文案唯一实现（渲染层与主进程共用，纯函数零依赖）。
//
// value 语义（与 CouponTemplateView / CouponView 契约一致）：
//   - FIXED_AMOUNT：减免金额（元）
//   - DISCOUNT：减免百分比（1–99，即「减 Y%」）
//
// ⚠️ 结算口径以 src/lib/ledger.ts 的 quoteOrder 为准：DISCOUNT 的实际减免 =
//    原价 × value / 100。所以 value=10 表示**减 10%（即 9 折）**，绝不是 1 折。
//    历史上收银台按 value/10 拼「折」、营销页按 value% 拼「折」，两处都与实算不符，
//    且都把优惠说得远大于实际。现统一收敛到本文件，三处文案不得各自拼装。

import { formatYuan } from "@/lib/format";

export type CouponType = "FIXED_AMOUNT" | "DISCOUNT";

/** 折扣券对应的实付折数：value 为减免百分比，value=10 → 9 折 */
export function couponFactorOf(value: number): number {
  const v = Number.isFinite(value) ? value : 0;
  return Math.max(0, (100 - v) / 10);
}

/** 折数文案：9 / 8.5 / 0.1（去掉无意义的 .0） */
export function formatCouponFactor(value: number): string {
  return couponFactorOf(value).toFixed(1).replace(/\.0$/, "");
}

/**
 * 券的**实际优惠**文案 —— 模板列表 / 已发出的券 / 收银台可用券 / 发券详情统一用它。
 * DISCOUNT 显示实付折数（减 10% → 9 折），与结算结果一致，不会夸大优惠。
 */
export function formatCouponBenefit(type: CouponType, value: number): string {
  if (type === "FIXED_AMOUNT") return `减 ¥${formatYuan(value)}`;
  return `${formatCouponFactor(value)}折`;
}
