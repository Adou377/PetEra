/**
 * 跨平台联网版 Prisma CLI 包装。
 *
 * 用法：node scripts/prisma-cloud.cjs <prisma 命令...>
 * 示例：
 *   node scripts/prisma-cloud.cjs validate
 *   node scripts/prisma-cloud.cjs migrate deploy
 *   node scripts/prisma-cloud.cjs generate
 *
 * 通过 PETERA_DB_TARGET=cloud 让 prisma.config.ts 切换到
 * prisma/schema.cloud.prisma + prisma/migrations-cloud + CLOUD_DATABASE_URL。
 * 不依赖 shell 环境变量语法，Windows / macOS / Linux 行为一致。
 */
const path = require("path");
const { spawnSync } = require("child_process");

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("用法：node scripts/prisma-cloud.cjs <prisma 命令...>");
  process.exit(1);
}

const cli = require.resolve("prisma/build/index.js");
const result = spawnSync(process.execPath, [cli, ...args], {
  stdio: "inherit",
  env: { ...process.env, PETERA_DB_TARGET: "cloud" },
  cwd: path.resolve(__dirname, ".."),
});

process.exit(result.status ?? 1);
