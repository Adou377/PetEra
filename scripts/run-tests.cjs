#!/usr/bin/env node
/**
 * 测试运行器：跨平台地跑单元测试 / 端到端测试。
 *
 * 为什么需要它：脚本里 import 了 `server-only` 的模块（`@/lib/prisma`、`@/lib/ledger` 等）。
 * `server-only` 包靠 `react-server` export condition 导出空模块，所以必须带
 * `NODE_OPTIONS="--conditions=react-server"` 运行 —— 而这个环境变量没法写进 npm script：
 * Windows 要 `set X=... &&`，POSIX 要 `X=... cmd`，两套语法互不兼容。
 * 统一在这里注入，新人和 CI 只需要 `npm test`。
 *
 * 用法：
 *   node scripts/run-tests.cjs          # 全部
 *   node scripts/run-tests.cjs unit     # 只跑单元测试（纯函数，不碰数据库）
 *   node scripts/run-tests.cjs e2e      # 只跑端到端验证（临时库）
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");

/** 单元测试：纯函数内核，秒级完成 */
const UNIT = [
  "scripts/dashboard-core.test.ts",
  "scripts/payment-allocation.test.ts",
  "scripts/commission.test.ts",
  "scripts/coupon-display.test.ts",
  "scripts/schema-version.test.ts",
  "scripts/avatar.test.ts",
  "scripts/theme-wipe.test.ts",
  "scripts/request-context.test.ts",
  "scripts/web-auth-guard.test.ts",
  "scripts/cn-merge.test.ts",
  "scripts/settings-nav.test.ts",
  "scripts/audit-log.test.ts",
  "scripts/pg-rls-wiring.test.ts",
];

/** 端到端验证：真实临时库 / 真实 handler，逐个建库跑完即删 */
const E2E = [
  "scripts/dashboard-parity.e2e.ts",
  "scripts/commission-parity.e2e.ts",
  "scripts/commission-snapshot.e2e.ts",
  "scripts/staff-resign.e2e.ts",
  "scripts/member-lookup.e2e.ts",
  "scripts/commission-handler.e2e.ts",
  "scripts/package-refund.e2e.ts",
  "scripts/status-guard.e2e.ts",
  "scripts/metrics-parity.e2e.ts",
  "scripts/inventory-consistency.e2e.ts",
  "scripts/booking-batch.e2e.ts",
  "scripts/pagination-sort.e2e.ts",
  "scripts/redemption-drift-login.e2e.ts",
  "scripts/tenant-isolation.e2e.ts",
  "scripts/cloud-auth.e2e.ts",
  "scripts/desktop-wiring.e2e.ts",
  "scripts/p3-core.e2e.ts",
  "scripts/p4-offline.e2e.ts",
  "scripts/p5-verify.e2e.ts",
  "scripts/local-import.e2e.ts",
  // 幂等包装器本机端（SQLite）语义回归（WP2）
  "scripts/idempotency.e2e.ts",
  // 寄养草稿挂单语义回归（WP3）
  "scripts/boarding-hold.e2e.ts",
  // 改价信任边界回归（WP4）：本机锚定 + 云端权限 gate
  "scripts/price-anchor.e2e.ts",
  // member-level-visual 有一组后端字段断言，同样需要数据库与 react-server condition
  "scripts/member-level-visual.test.ts",
];

/** 真实 PostgreSQL 云端回归（需要本地 docker compose PG 就绪，默认不进 all） */
const PG = ["scripts/cloud-pg.e2e.ts"];

const mode = process.argv[2] || "all";
const groups =
  mode === "unit"
    ? [UNIT]
    : mode === "e2e"
      ? [E2E]
      : mode === "pg"
        ? [PG]
        : mode === "all"
          ? [UNIT, E2E]
          : null;

if (!groups) {
  console.error(`未知参数：${mode}（可用：all / unit / e2e / pg）`);
  process.exit(2);
}

const env = { ...process.env };
env.NODE_OPTIONS = [env.NODE_OPTIONS, "--conditions=react-server"]
  .filter(Boolean)
  .join(" ");

const results = [];
let failed = 0;

for (const group of groups) {
  for (const file of group) {
    const label = path.relative(root, path.join(root, file));
    process.stdout.write(`\n▶ ${label}\n`);
    const started = Date.now();
    const r = spawnSync(process.execPath, [tsxCli, file], {
      cwd: root,
      env,
      stdio: "inherit",
      shell: false,
    });
    const ok = r.status === 0;
    if (!ok) failed += 1;
    results.push({ label, ok, ms: Date.now() - started });
  }
}

process.stdout.write("\n──────── 测试汇总 ────────\n");
for (const r of results) {
  const mark = r.ok ? "✓" : "✗";
  const secs = (r.ms / 1000).toFixed(1);
  process.stdout.write(`${mark} ${r.label}  (${secs}s)\n`);
}
const total = results.length;
process.stdout.write(
  `\n共 ${total} 个脚本，${total - failed} 通过，${failed} 失败\n`,
);

if (failed > 0) process.exit(1);
process.stdout.write("全部通过 ✓\n");
