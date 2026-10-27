// 启动链：迁移 → 引导数据 → 积分过期清理 → 智能提醒扫描 → 审计日志清理。
// 仅本地 SQLite 模式执行；远程数据源（预留）由服务端管理，跳过本地启动链。
import { runMigrations } from "@/lib/db/migrate";
import { ensureBootstrapData } from "@/lib/db/seed";
import { expireOverduePoints } from "@/lib/points-expire";
import { scanReminders } from "@/lib/reminders";
import { getPrisma, getRuntime } from "./runtime";

export async function runStartup(opts: { demo?: boolean; log?: (msg: string) => void } = {}): Promise<void> {
  const log = opts.log ?? ((msg: string) => console.log(`[startup] ${msg}`));
  const { database } = getRuntime().config;

  // 1. 数据库迁移（prisma migrate deploy 等价，首次启动自建库表）
  try {
    const migration = await runMigrations(database.url);
    if (migration.applied.length > 0) {
      log(`已应用数据库迁移：${migration.applied.join(", ")}`);
    }
  } catch (e) {
    log(`数据库迁移失败：${e instanceof Error ? e.message : String(e)}`);
    // 迁移失败时库表不可用，后续步骤无意义；起服务但页面将呈现错误
    return;
  }

  // 2. 首次启动引导数据
  try {
    const bootstrap = await ensureBootstrapData(getPrisma(), {
      demo: opts.demo !== false,
    });
    if (bootstrap.bootstrapped) {
      log(`已初始化本地数据库${bootstrap.demo ? "（含演示数据）" : "（核心引导数据）"}`);
    }
  } catch (e) {
    log(`引导数据初始化失败：${e instanceof Error ? e.message : String(e)}`);
  }

  // 3. 积分过期清理（幂等）
  try {
    const result = await expireOverduePoints();
    if (result.batches > 0) {
      log(`积分过期清理：${result.batches} 批次、${result.points} 积分`);
    }
  } catch (e) {
    log(`积分过期清理失败：${e instanceof Error ? e.message : String(e)}`);
  }

  // 4. 智能提醒扫描（幂等：生日 / 疫苗 / 寄养到期 / 库存预警）
  try {
    const result = await scanReminders();
    if (result.disabled) {
      log("智能提醒已关闭，跳过扫描");
    } else if (result.created > 0 || result.resolved > 0) {
      log(`智能提醒扫描：新增 ${result.created} 条，库存恢复自动完成 ${result.resolved} 条`);
    }
  } catch (e) {
    log(`智能提醒扫描失败：${e instanceof Error ? e.message : String(e)}`);
  }

  // 5. 审计日志清理（仅保留近 90 天，与 UI tabs 上限对齐；幂等）
  try {
    const prisma = getPrisma();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 90);
    const result = await prisma.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
    if (result.count > 0) {
      log(`审计日志清理：删除 ${result.count} 条超 90 天记录`);
    }
  } catch (e) {
    log(`审计日志清理失败：${e instanceof Error ? e.message : String(e)}`);
  }
}
