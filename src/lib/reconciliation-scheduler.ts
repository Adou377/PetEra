// 日终对账调度入口（P2-13）：云端服务启动后定时遍历全部 ACTIVE 门店执行对账，
// 每个门店在 reconcileStore 内部以 runWithPgRls 独立事务执行（含 RLS 上下文）。
import { getPrisma } from "../../electron/backend/runtime";
import { reconcileStore } from "./reconciliation";
import type { DashboardRangeInput } from "./contract/dashboard";

export type ScheduledReconcileResult = {
  storeId: string;
  ok: boolean;
  diffs: number;
  error?: string;
};

/** 遍历全部启用门店执行一次对账（单店失败不影响其他门店） */
export async function runReconciliationForAllStores(
  range: DashboardRangeInput = { preset: "yesterday" }
): Promise<ScheduledReconcileResult[]> {
  const stores = await getPrisma().store.findMany({
    where: { status: "ACTIVE" },
    select: { id: true },
  });
  const results: ScheduledReconcileResult[] = [];
  for (const store of stores) {
    try {
      const report = await reconcileStore(store.id, range);
      results.push({ storeId: store.id, ok: true, diffs: report.diffs.length });
      if (report.diffs.length > 0) {
        console.error(`[reconcile][${store.id}] 发现 ${report.diffs.length} 项差异`);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      results.push({ storeId: store.id, ok: false, diffs: 0, error: message });
      console.error(`[reconcile][${store.id}] 对账失败：${message}`);
    }
  }
  return results;
}

/**
 * 启动日终对账调度器：
 * - RECONCILE_ENABLED=false 关闭；
 * - RECONCILE_INTERVAL_MS 定时间隔（默认 24 小时）；
 * - RECONCILE_INITIAL_DELAY_MS 启动后首次执行延迟（默认 5 分钟，避免阻塞启动）。
 */
export function startReconciliationScheduler(): () => void {
  if (process.env.RECONCILE_ENABLED === "false") return () => {};
  const intervalMs =
    Number(process.env.RECONCILE_INTERVAL_MS ?? 24 * 60 * 60 * 1000) || 24 * 60 * 60 * 1000;
  const initialDelayMs = Math.max(
    0,
    Number(process.env.RECONCILE_INITIAL_DELAY_MS ?? 5 * 60 * 1000) || 0
  );

  let interval: ReturnType<typeof setInterval> | null = null;
  const run = async () => {
    try {
      await runReconciliationForAllStores();
    } catch (e) {
      console.error(`[reconcile] 调度执行失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const timeout = setTimeout(() => {
    void run();
    interval = setInterval(() => void run(), intervalMs);
    interval.unref?.();
  }, initialDelayMs);
  timeout.unref?.();

  return () => {
    clearTimeout(timeout);
    if (interval) clearInterval(interval);
  };
}
