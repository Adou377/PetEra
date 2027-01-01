/**
 * esbuild 主进程打包脚本。
 * - electron/src/main.ts → dist/electron/main.mjs（ESM，内含全部业务后端 + 主进程逻辑）
 * - electron/src/preload.ts → dist/electron/preload.cjs（sandbox 兼容）
 *
 * 关键别名：
 * - { "@" → src }           解析业务代码的路径别名
 * - { "@/lib/prisma" → electron/backend/prisma-stub.ts }  把 prisma 单例替换为主进程运行时实例
 * - { "@/generated/prisma/client" → src/generated/prisma/client } 锁定 SQLite 产物（禁止混入 PG Client）
 * - { "server-only" → 空模块 }  剥离仅 Next 端的导入守卫
 * external：electron（内置）、@libsql/*（含 .node 原生）、@prisma/*（生成客户端运行时，由打包阶段复制 node_modules）
 */
const { build } = require("esbuild");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "dist", "electron");

const alias = {
  "@/generated/prisma/client": path.join(root, "src", "generated", "prisma", "client"),
  "@/lib/prisma": path.join(root, "electron", "backend", "prisma-stub.ts"),
  "server-only": path.join(root, "scripts", "empty-module.cjs"),
  "@": path.join(root, "src"),
};

const shared = {
  bundle: true,
  platform: "node",
  target: "node22",
  alias,
  external: ["electron", "@libsql/*", "@prisma/*"],
  logLevel: "info",
  sourcemap: false,
};

/** 桌面产物守卫：禁止混入联网版 PostgreSQL Client / Adapter */
function assertSqliteOnly(file) {
  const code = fs.readFileSync(file, "utf8");
  for (const token of ["generated/prisma-pg", "@prisma/adapter-pg", "PrismaPg"]) {
    if (code.includes(token)) {
      throw new Error(`[esbuild] 桌面产物 ${path.basename(file)} 混入联网版 PG 依赖（${token}）`);
    }
  }
}

async function main() {
  await build({
    ...shared,
    entryPoints: [path.join(root, "electron", "src", "main.ts")],
    format: "esm",
    outfile: path.join(outDir, "main.mjs"),
  });
  assertSqliteOnly(path.join(outDir, "main.mjs"));
  await build({
    ...shared,
    entryPoints: [path.join(root, "electron", "src", "preload.ts")],
    format: "cjs",
    outfile: path.join(outDir, "preload.cjs"),
  });
  assertSqliteOnly(path.join(outDir, "preload.cjs"));
  console.log("[esbuild] 完成 →", outDir);
}

main().catch((e) => {
  console.error("[esbuild] 失败：", e);
  process.exit(1);
});