/**
 * esbuild 主进程打包脚本。
 * - electron/src/main.ts → dist/electron/main.mjs（ESM，内含全部业务后端 + 主进程逻辑）
 * - electron/src/preload.ts → dist/electron/preload.cjs（sandbox 兼容）
 *
 * 关键别名：
 * - { "@" → src }           解析业务代码的路径别名
 * - { "@/lib/prisma" → electron/backend/prisma-stub.ts }  把 prisma 单例替换为主进程运行时实例
 * - { "server-only" → 空模块 }  剥离仅 Next 端的导入守卫
 * external：electron（内置）、@libsql/*（含 .node 原生）、@prisma/*（生成客户端运行时，由打包阶段复制 node_modules）
 */
const { build } = require("esbuild");
const path = require("path");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "dist", "electron");

const alias = {
  "@": path.join(root, "src"),
  "@/lib/prisma": path.join(root, "electron", "backend", "prisma-stub.ts"),
  "server-only": path.join(root, "scripts", "empty-module.cjs"),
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

async function main() {
  await build({
    ...shared,
    entryPoints: [path.join(root, "electron", "src", "main.ts")],
    format: "esm",
    outfile: path.join(outDir, "main.mjs"),
  });
  await build({
    ...shared,
    entryPoints: [path.join(root, "electron", "src", "preload.ts")],
    format: "cjs",
    outfile: path.join(outDir, "preload.cjs"),
  });
  console.log("[esbuild] 完成 →", outDir);
}

main().catch((e) => {
  console.error("[esbuild] 失败：", e);
  process.exit(1);
});