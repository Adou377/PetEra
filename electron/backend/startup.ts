// 启动链：迁移 → 引导数据 → 智能提醒扫描 → 券 / 套餐过期状态同步。
// 仅本地 SQLite 模式执行；远程数据源（预留）由服务端管理，跳过本地启动链。
import { runMigrations } from "@/lib/db/migrate";
import { ensureBootstrapData } from "@/lib/db/seed";
import { scanReminders } from "@/lib/reminders";
import { syncExpiredCoupons } from "./marketing";
import { syncExpiredPackages } from "./packages";
import { getPrisma, getRuntime } from "./runtime";
import { assertSmsConfig } from "@/lib/sms-code";

export async function runStartup(opts: { demo?: boolean; log?: (msg: string) => void } = {}): Promise<void> {
  const log = opts.log ?? ((msg: string) => console.log(`[startup] ${msg}`));

  // 启动期 fail-fast：生产环境禁止 local-mock 短信（PRD §10.4）；
  // 桌面单机版不发短信，未配置 SMS_PROVIDER 时不阻断桌面启动。
  assertSmsConfig({ allowMissingProvider: true });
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

  // 3. 智能提醒扫描（幂等：生日 / 疫苗 / 寄养到期 / 库存预警）
  try {
    const result = await scanReminders();
    if (result.created > 0 || result.resolved > 0) {
      log(`智能提醒扫描：新增 ${result.created} 条，库存恢复自动完成 ${result.resolved} 条`);
    }
  } catch (e) {
    log(`智能提醒扫描失败：${e instanceof Error ? e.message : String(e)}`);
  }

  // 4. 过期券 / 过期套餐状态同步（幂等：AVAILABLE→EXPIRED、ACTIVE→EXPIRED）
  try {
    const [expiredCoupons, expiredPackages] = await Promise.all([
      syncExpiredCoupons(),
      syncExpiredPackages(),
    ]);
    if (expiredCoupons > 0 || expiredPackages > 0) {
      log(`过期状态同步：券 ${expiredCoupons} 张，套餐 ${expiredPackages} 份`);
    }
  } catch (e) {
    log(`过期状态同步失败：${e instanceof Error ? e.message : String(e)}`);
  }
}
