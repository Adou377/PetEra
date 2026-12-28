// 查档匹配与排序判定（纯函数，零依赖）。
//
// 为什么需要它：检索走 SQLite 的 `LIKE`（Prisma `contains` 编译到 LIKE），
// 而排序原本用 JS `toLowerCase` 判定 —— **两套大小写规则不一致**：
//
//   · SQLite LIKE 只对 **ASCII** 字符不区分大小写；非 ASCII（中文、变音字母）是区分的。
//   · JS `toLowerCase()` 对所有 Unicode 都转小写。
//
// 后果（实测）：搜 `TOM` 时 SQLite 能查到 `tom`，但 JS 判定 `tom` 只是「前缀匹配」
// 而不是「精确匹配」—— 一个在结果里看起来是精确命中的记录，排序上却不是第一名。
//
// 修法：让排序用与检索**同一套**规则 —— 大小写折叠只作用于 ASCII。

/** ASCII 大小写折叠（只处理 a-z / A-Z），非 ASCII 原样保留。 */
export function asciiLower(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : s[i];
  }
  return out;
}

/**
 * 查档排序等级（数字越小越靠前）：
 *   0 = 姓名精确匹配
 *   1 = 姓名前缀匹配
 *   2 = 宠物名命中
 *   3 = 其它（手机号 / 微信号命中）
 *
 * 判定规则与检索（SQLite LIKE）保持一致：ASCII 不区分大小写，非 ASCII 区分。
 */
export function memberMatchRank(
  memberName: string,
  petNames: string[],
  query: string
): number {
  const q = asciiLower(query);
  const name = asciiLower(memberName);
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (petNames.some((p) => asciiLower(p).includes(q))) return 2;
  return 3;
}
