// 积分计算（设计文档 §2.6）
// 可用积分 = 各批次剩余量之和（未过期）
// 即将过期积分 = 未来 30 天内到期批次剩余量合计

export type PointsBatchLite = {
  id?: string;
  remainingPoints: number;
  expiresAt: Date;
};

// 可用积分：所有未过期批次剩余量之和
export function availablePoints(batches: PointsBatchLite[]): number {
  const now = new Date();
  return batches
    .filter((b) => b.expiresAt > now && b.remainingPoints > 0)
    .reduce((sum, b) => sum + b.remainingPoints, 0);
}

// 即将过期积分：未来 30 天内到期的批次剩余量合计
export function expiringSoonPoints(
  batches: PointsBatchLite[],
  days = 30
): number {
  const now = new Date();
  const horizon = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  return batches
    .filter(
      (b) =>
        b.expiresAt > now &&
        b.expiresAt <= horizon &&
        b.remainingPoints > 0
    )
    .reduce((sum, b) => sum + b.remainingPoints, 0);
}

// 已过期积分：已到期的批次剩余量合计
export function expiredPoints(batches: PointsBatchLite[]): number {
  const now = new Date();
  return batches
    .filter((b) => b.expiresAt <= now && b.remainingPoints > 0)
    .reduce((sum, b) => sum + b.remainingPoints, 0);
}

// 积分批次到期日 = 获得日 + 12 个月（默认）
export function batchExpiryDate(earnedAt: Date, validMonths = 12): Date {
  const expiry = new Date(earnedAt);
  expiry.setMonth(expiry.getMonth() + validMonths);
  return expiry;
}

// 格式化积分（千分位）
export function formatPoints(points: number): string {
  return points.toLocaleString("zh-CN");
}
