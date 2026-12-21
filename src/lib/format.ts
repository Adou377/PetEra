// 通用金额 / 数字格式化工具（纯函数，渲染层与主进程共用）
// 统一口径：金额内部以「分」运算，展示时转「元」；元金额固定两位小数 + 千分位。

/** 分 ⇄ 元 换算（整数分 → 元数值） */
export const toCents = (yuan: number): number => Math.round(yuan * 100);
export const toYuan = (cents: number): number => cents / 100;

/** 元金额展示：千分位 + 固定两位小数（不含货币符号） */
export function formatYuan(n: number): string {
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 分 → 元展示字符串（固定两位小数、无千分位，如 12.50） */
export function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** 分 → 输入框用元字符串（去除多余尾零，避免浮点尾差） */
export function centsToYuanInput(cents: number): string {
  return String(Number((cents / 100).toFixed(2)));
}

/** 元金额文本 → 展示串：千分位、最多两位小数；默认带 ¥ 前缀，非法值返回 fallback */
export function formatYuanText(
  raw: string,
  options: { prefix?: string; fallback?: string } = {}
): string {
  const { prefix = "¥", fallback = "—" } = options;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return `${prefix}${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
}
