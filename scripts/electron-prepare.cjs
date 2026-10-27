/**
 * 打包前资源整理：静态导出产物 + 主进程 bundle + 原生依赖 组装为可分发的 dist/app。
 * 前置：已执行 `next build`（产出 out/）与 `electron:esbuild`（产出 dist/electron/）。
 *
 * 产物布局：
 *   dist/app/
 *     electron/main.mjs, preload.cjs   ← esbuild 主进程产物（含全部后端业务）
 *     renderer/**                      ← out/ 静态导出产物（生产经 app:// 协议加载）
 *     prisma/migrations/               ← 启动迁移 SQL
 *     node_modules/@libsql/**          ← 原生驱动（sqlite/napi 二进制 + 纯 JS 运行时）
 *     node_modules/@prisma/**          ← 运行时依赖白名单（adapter / client runtime）
 *     package.json                     ← main 指向 electron/main.mjs
 */
const fs = require("fs");
const path = require("path");

const webRoot = path.resolve(__dirname, "..");
const outDir = path.join(webRoot, "dist", "app");

const PRISMA_RUNTIME_PKGS = [
  "client",
  "client-runtime-utils",
  "adapter-libsql",
  "driver-adapter-utils",
  "debug",
];

function copyDir(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error(`缺少目录：${src}`);
  }
  fs.cpSync(src, dest, { recursive: true });
}

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

function main() {
  for (const rel of ["dist/electron/main.mjs", "dist/electron/preload.cjs", "out/index.html"]) {
    if (!fs.existsSync(path.join(webRoot, ...rel.split("/")))) {
      throw new Error(`缺少构建产物：${rel}（请先执行 npm run build 与 npm run esbuild:electron）`);
    }
  }

  console.log("[prepare] 清理旧产物 dist/app …");
  rmrf(outDir);
  fs.mkdirSync(outDir, { recursive: true });

  console.log("[prepare] 复制静态导出产物 → renderer/ …");
  copyDir(path.join(webRoot, "out"), path.join(outDir, "renderer"));

  console.log("[prepare] 复制主进程产物 → electron/ …");
  fs.mkdirSync(path.join(outDir, "electron"), { recursive: true });
  fs.copyFileSync(
    path.join(webRoot, "dist", "electron", "main.mjs"),
    path.join(outDir, "electron", "main.mjs")
  );
  fs.copyFileSync(
    path.join(webRoot, "dist", "electron", "preload.cjs"),
    path.join(outDir, "electron", "preload.cjs")
  );

  console.log("[prepare] 复制 prisma/migrations …");
  copyDir(path.join(webRoot, "prisma", "migrations"), path.join(outDir, "prisma", "migrations"));

  // ---- 原生 / 运行时依赖（esbuild external 的部分） ----
  console.log("[prepare] 复制 @libsql 运行时依赖 …");
  copyDir(path.join(webRoot, "node_modules", "@libsql"), path.join(outDir, "node_modules", "@libsql"));

  for (const pkg of PRISMA_RUNTIME_PKGS) {
    const src = path.join(webRoot, "node_modules", "@prisma", pkg);
    if (!fs.existsSync(src)) throw new Error(`缺少 @prisma/${pkg} 依赖`);
    console.log(`[prepare] 复制 node_modules/@prisma/${pkg} …`);
    copyDir(src, path.join(outDir, "node_modules", "@prisma", pkg));
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(webRoot, "package.json"), "utf8"));
  const appPackageJson = {
    name: "pet-manager-desktop",
    productName: "宠纪 PetEra",
    version: pkg.version || "0.1.0",
    description: "宠纪 PetEra · 宠物店经营管理后台（Electron 桌面离线版，本地 SQLite）",
    main: "electron/main.mjs",
    private: true,
    author: pkg.author || "",
  };
  fs.writeFileSync(
    path.join(outDir, "package.json"),
    JSON.stringify(appPackageJson, null, 2),
    "utf8"
  );

  // @libsql 原生二进制按平台/架构选择（需在目标平台执行过 npm install 才会存在）
  const LIBSQL_PLATFORM_DIR = {
    "win32-x64": "win32-x64-msvc",
    "win32-arm64": "win32-arm64-msvc",
    "darwin-x64": "darwin-x64",
    "darwin-arm64": "darwin-arm64",
    "linux-x64": "linux-x64-gnu",
    "linux-arm64": "linux-arm64-gnu",
  };
  const libsqlPlatformDir = LIBSQL_PLATFORM_DIR[`${process.platform}-${process.arch}`];
  if (!libsqlPlatformDir) {
    throw new Error(`不支持的打包平台：${process.platform}-${process.arch}`);
  }

  // 健康检查
  const required = [
    "electron/main.mjs",
    "electron/preload.cjs",
    "renderer/index.html",
    "prisma/migrations",
    `node_modules/@libsql/${libsqlPlatformDir}/index.node`,
    "node_modules/@prisma/client/package.json",
  ];
  for (const rel of required) {
    const p = path.join(outDir, rel);
    if (!fs.existsSync(p)) {
      const hint = rel.startsWith("node_modules/@libsql/")
        ? `（提示：@libsql 原生二进制仅存在安装平台，请在 ${process.platform}-${process.arch} 环境执行 npm install 后重新打包）`
        : "";
      throw new Error(`整理后缺少关键文件：${rel}${hint}`);
    }
  }

  console.log("[prepare] 完成 →", outDir);
}

main();