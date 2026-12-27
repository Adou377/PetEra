// 收银台支付方式互斥分配内核（纯函数，零依赖，客户端组件可直接引入）。
//
// 口径：各支付方式互斥——某一方式的可输入上限 = 应收 − 其他方式已分配之和。
// 超额输入时只把当前方式截断到上限，绝不挤占或扣减其他方式已输入的金额。
// 组合支付总额恒不超过应收；清空某一方式后，其余方式的可输入额度自动释放。

export type PaymentEntryLike<M extends string = string> = {
  method: M;
  cents: number;
};

/** 当前方式允许的最大金额（分） */
export function paymentCapCents<M extends string>(
  settledCents: number,
  payments: ReadonlyArray<PaymentEntryLike<M>>,
  method: M
): number {
  const otherPaidCents = payments.reduce(
    (sum, p) => (p.method === method ? sum : sum + p.cents),
    0
  );
  return Math.max(0, Math.round(settledCents) - otherPaidCents);
}

/** 设置某一方式的金额，返回新的支付分配数组（不修改入参） */
export function setPaymentAmount<M extends string>(
  settledCents: number,
  payments: ReadonlyArray<PaymentEntryLike<M>>,
  method: M,
  cents: number
): PaymentEntryLike<M>[] {
  const rest = payments.filter((p) => p.method !== method);
  const next = Number.isFinite(cents)
    ? Math.max(0, Math.min(Math.round(cents), paymentCapCents(settledCents, payments, method)))
    : 0;
  return next > 0 ? [...rest, { method, cents: next }] : rest;
}
