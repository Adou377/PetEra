// 积分过期清零（设计文档 §2.6）— server-only，仅服务端可调用
// 分离自 points.ts（后者为客户端可用的纯函数工具）
import "server-only";

import { prisma } from "@/lib/prisma";

// 过期清零：扫描已到期批次，剩余积分清零并写 EXPIRE 日志。
// 幂等：二次调用无剩余过期批次。返回清理的批次数与积分数。
export async function expireOverduePoints(now = new Date()): Promise<{
  batches: number;
  points: number;
}> {
  return await prisma.$transaction(async (tx) => {
    const overdue = await tx.pointsBatch.findMany({
      where: {
        expiresAt: { lte: now },
        remainingPoints: { gt: 0 },
      },
      orderBy: { expiresAt: "asc" },
    });

    let clearedPoints = 0;
    for (const batch of overdue) {
      if (batch.remainingPoints <= 0) continue;
      clearedPoints += batch.remainingPoints;

      await tx.pointsLog.create({
        data: {
          memberId: batch.memberId,
          type: "EXPIRE",
          amount: -batch.remainingPoints,
          balanceAfter: 0,
          batchId: batch.id,
          remark: `积分过期清零（${now.toISOString().slice(0, 10)}）`,
        },
      });
      await tx.pointsBatch.update({
        where: { id: batch.id },
        data: { remainingPoints: 0 },
      });
    }

    return { batches: overdue.length, points: clearedPoints };
  });
}
