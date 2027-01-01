/**
 * 云端 HTTP API 服务打包脚本。
 * - 入口 scripts/cloud-server.ts → dist/cloud/server.mjs（ESM，Node22）
 * - 关键别名：
 *   { "@/lib/prisma" → src/lib/backend/pg-prisma-stub.ts }  锁定 PostgreSQL Client
 *   { "@/generated/prisma/client" → src/generated/prisma-pg/client } 禁止混入 SQLite Client
 * - 与桌面端 esbuild-electron.cjs 对称：桌面锁定 SQLite，云端锁定 PG。
 */
const { build } = require("esbuild");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "dist", "cloud");
const outfile = path.join(outDir, "server.mjs");

const alias = {
  "@/lib/prisma": path.join(root, "src", "lib", "backend", "pg-prisma-stub.ts"),
  "@/lib/prisma-factory": path.join(root, "src", "lib", "backend", "pg-prisma-factory.ts"),
  "@/generated/prisma/client": path.join(root, "src", "generated", "prisma-pg", "client"),
  "server-only": path.join(root, "scripts", "empty-module.cjs"),
  // 纯 Node 运行环境没有 electron 模块；桌面专属信道在 http-api 中拦截
  electron: path.join(root, "scripts", "empty-electron.cjs"),
};

async function main() {
  await build({
    entryPoints: [path.join(root, "scripts", "cloud-server.ts")],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    outfile,
    alias,
    // 内联的 CJS 依赖（dotenv 等）在 ESM 产物里需要 createRequire 才能动态 require
    banner: {
      js: "import { createRequire as __peteraCreateRequire } from 'node:module'; const require = __peteraCreateRequire(import.meta.url);",
    },
    external: ["@prisma/*", "pg", "@libsql/*"],
    logLevel: "info",
    sourcemap: false,
  });
  const code = fs.readFileSync(outfile, "utf8");
  if (code.includes("@prisma/adapter-libsql") || code.includes("src/generated/prisma/client")) {
    throw new Error("[cloud] 云端产物混入 SQLite 依赖，构建失败");
  }
  console.log("[cloud] 完成 →", outfile);
}

main().catch((e) => {
  console.error("[cloud] 失败：", e);
  process.exit(1);
});
