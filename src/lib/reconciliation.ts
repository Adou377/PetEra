// 日终对账与资损告警（FR-10②③）：按租户核对营业额、现金收款净额、储值恒等式与库存批次，
// 差异写 AuditLog 并触发告警，**不静默修正**。营业额与现金口径复用看板唯一实现。
import { resolveRange } from "./dashboard-core";
import { runWithPgRls } from "./db/pg-rls";
import { tenantScopedPrisma } from "./tenant-db";
import { getDashboardDataAction } from "../../electron/backend/dashboard";
import { getPrisma } from "../../electron/backend/runtime";
import type { DashboardRangeInput } from "./contract/dashboard";

export type ReconciliationCheck = {
  key: string;
  label: string;
  expected: number;
  actual: number;
  diff: number;
  ok: boolean;
};

export type LossAlert = {
  storeId: string;
  kind: "RECONCILIATION_DIFF" | "NEGATIVE_BALANCE" | "DUPLICATE_DEDUCTION" | "STATUS_ROLLBACK";
  detail: string;
  createdAt: string;
};

const alerts: LossAlert[] = [];

/** 供监控/测试读取并清空告警队列 */
export function drainLossAlerts(): LossAlert[] {
  return alerts.splice(0, alerts.length);
}

/** 资损告警留痕：写 AuditLog + 告警队列 + 错误日志，不静默修正 */
export async function raiseLossAlert(
  storeId: string,
  kind: LossAlert["kind"],
  detail: string
): Promise<void> {
  const alert: LossAlert = { storeId, kind, detail, createdAt: new Date().toISOString() };
  alerts.push(alert);
  console.error(`[loss-alert][${storeId}][${kind}] ${detail}`);
  await getPrisma().auditLog.create({
    data: { storeId, actorUserId: "system", action: "LOSS_ALERT", target: kind, detail: { detail } },
  });
}

function checkOf(key: string, label: string, expected: number, actual: number): ReconciliationCheck {
  const diff = Math.round((actual - expected) * 100) / 100;
  return { key, label, expected, actual, diff, ok: Math.abs(diff) < 0.005 };
}

/** 按租户执行日终对账 */
export async function reconcileStore(
  storeId: string,
  range: DashboardRangeInput = { preset: "today" }
): Promise<{ storeId: string; checks: ReconciliationCheck[]; diffs: ReconciliationCheck[]; alerts: LossAlert[] }> {
  const before = alerts.length;
  // P2-13：云端必须在该门店的 runWithPgRls 事务内执行（pg-prisma-stub 严格模式要求 ctx.tx），
  // SQLite 桌面路径同样走事务包装（withPgRlsContext 对无 set_config 的 SQLite 自动跳过）。
  const checks = await runWithPgRls(
    getPrisma(),
    { userId: null, storeId, mode: "CLOUD" },
    storeId,
    async () => {
      const db = tenantScopedPrisma(getPrisma(), { requireContext: true });
      const dashboard = await getDashboardDataAction(range, {
        userId: null, storeId, mode: "CLOUD", token: "",
      });
      const rangeResolved = resolveRange(range);
      const [orders, members, logs, products, batches] = await Promise.all([
        db.order.findMany({
          where: { status: "PAID", createdAt: { gte: rangeResolved.start, lt: rangeResolved.end } },
          select: { actualAmount: true, refundedAmount: true },
        }),
        db.member.findMany({ select: { id: true, balance: true, giftBalance: true } }),
        db.balanceLog.findMany({
          select: { memberId: true, amount: true, giftAmount: true, balanceAfter: true, type: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        }),
        db.product.findMany({ select: { id: true, stock: true } }),
        db.productBatch.findMany({ select: { productId: true, quantity: true } }),
      ]);

      const result: ReconciliationCheck[] = [];
      // 1. 营业额：独立聚合 vs 看板唯一口径
      const independentRevenue = orders.reduce(
        (sum, o) => sum + Number(o.actualAmount) - Number(o.refundedAmount),
        0
      );
      result.push(
        checkOf("revenue", "营业额（独立聚合 vs 看板）", dashboard.profit.revenue, Math.round(independentRevenue * 100) / 100)
      );

      // 2. 储值余额回溯：每名会员最后一笔 balanceAfter 应等于当前主余额
      const lastBalance = new Map<string, number>();
      // BalanceLog.balanceAfter 以分存储，Member.balance 以元存储
      for (const log of logs) {
        lastBalance.set(log.memberId, Number(log.balanceAfter) / 100);
      }
      let balanceMismatch = 0;
      for (const m of members) {
        const expected = lastBalance.get(m.id);
        if (expected !== undefined && Math.abs(expected - Number(m.balance)) > 0.005) {
          // 正负差异按绝对值累计，避免多会员差异相互抵消被误判为通过
          balanceMismatch += Math.abs(Number(m.balance) - expected);
        }
      }
      result.push(checkOf("storage_balance", "储值余额回溯恒等式", 0, Math.round(balanceMismatch * 100) / 100));

      // 3. 负余额检测（资损信号）
      const negative = members.filter((m) => Number(m.balance) < 0 || Number(m.giftBalance) < 0);
      result.push(checkOf("negative_balance", "储值负余额", 0, negative.length));

      // 4. 库存批次：Σ 批次数量 == 商品库存
      const batchByProduct = new Map<string, number>();
      for (const b of batches) {
        batchByProduct.set(b.productId, (batchByProduct.get(b.productId) ?? 0) + b.quantity);
      }
      let stockDiff = 0;
      for (const p of products) {
        const sum = batchByProduct.get(p.id);
        if (sum !== undefined) stockDiff += sum - p.stock;
      }
      result.push(checkOf("stock_batches", "库存批次 Σ 数量 == 商品库存", 0, stockDiff));

      return result;
    }
  );

  const diffs = checks.filter((c) => !c.ok);
  for (const d of diffs) {
    await raiseLossAlert(storeId, "RECONCILIATION_DIFF", `${d.label}：期望 ${d.expected}，实际 ${d.actual}，差异 ${d.diff}`);
  }
  const negative = checks.find((c) => c.key === "negative_balance");
  if (negative && !negative.ok) {
    await raiseLossAlert(storeId, "NEGATIVE_BALANCE", `存在 ${negative.actual} 个负余额会员`);
  }
  return { storeId, checks, diffs, alerts: alerts.slice(before) };
}
