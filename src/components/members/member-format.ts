/** 会员列表展示格式化：纯函数、零依赖，卡片与表格共用，避免两处口径漂移。 */

/** 到期日补零为 YYYY-MM-DD；空值或非法日期显示「—」 */
export function formatMemberDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** 金额统一千分位并保留两位小数 */
export function formatMoney(n: number): string {
  return `¥${n.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * 金额字号档：只返回字号类，不改行高（行高由容器显式 leading 控制）。
 *
 * 两个作用域，互不混用：
 * - 表格口径 `balance` / `discount`：余额 15px、累计优惠 14px；超过 12 字符统一降级 13px。
 * - 卡片口径 `cardBalance` / `cardDiscount`：卡片数据带列宽固定（1fr / 90px / 70px），
 *   需要比表格更紧凑的梯度：
 *   · cardBalance：≤10 字符 17px / 11–12 字符 15px / ≥13 字符 13px
 *   · cardDiscount：≤11 字符 13px / ≥12 字符 12px
 *
 * 返回静态字面量类，保证 Tailwind 能扫描到。
 */
export function moneySizeClass(
  formatted: string,
  tier: "balance" | "discount" | "cardBalance" | "cardDiscount"
): string {
  if (tier === "cardBalance") {
    if (formatted.length <= 10) return "text-[17px]";
    if (formatted.length <= 12) return "text-[15px]";
    return "text-[13px]";
  }
  if (tier === "cardDiscount") {
    if (formatted.length <= 11) return "text-[13px]";
    return "text-[12px]";
  }
  if (formatted.length > 12) return "text-[13px]";
  return tier === "balance" ? "text-[15px]" : "text-[14px]";
}
