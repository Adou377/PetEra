// 预约时段冲突判定（纯函数，零依赖）。
//
// 为什么独立成文件：档期判定是「同一时段不能重复占用」的核心规则，
// 主进程（建单校验）与测试脚本都要用；放在 backend 里测试脚本引不到
// （backend 模块依赖 electron / prisma 单例）。

/**
 * 本地自然日序号：把时间点归一到「本地那一天的零点」的时间戳。
 * 用于按**自然日**比较区间（与 `boardingDays` 的计费口径一致）。
 *
 * 注意：不能拿 UTC 瞬时值直接和本地零点比 —— 必须两边都归一后再比，
 * 否则会漏判（比如入住 10:00 被当成「还没到入住日」）。
 */
export function localDayIndex(d: Date | string | number): number {
  const local = new Date(d);
  local.setHours(0, 0, 0, 0);
  return local.getTime();
}

/**
 * 时段重叠判定：两个区间 [aStart, aEnd) 与 [bStart, bEnd) 重叠
 * 当且仅当 aStart < bEnd 且 bStart < aEnd（半开区间，端点相接不算冲突）。
 */
export function rangesOverlap(
  aStart: Date | string | number,
  aEnd: Date | string | number,
  bStart: Date | string | number,
  bEnd: Date | string | number
): boolean {
  return (
    new Date(aStart).getTime() < new Date(bEnd).getTime() &&
    new Date(bStart).getTime() < new Date(aEnd).getTime()
  );
}

/**
 * 按自然日判定两个占用区间是否重叠。
 * 用于「笼位是否已被实际入住占用」—— 寄养按自然日计费，占用也是按日。
 */
export function dayRangesOverlap(
  aStart: Date | string | number,
  aEnd: Date | string | number,
  bStart: Date | string | number,
  bEnd: Date | string | number
): boolean {
  const a1 = localDayIndex(aStart);
  const a2 = localDayIndex(aEnd);
  const b1 = localDayIndex(bStart);
  const b2 = localDayIndex(bEnd);
  return a1 <= b2 && b1 <= a2;
}
