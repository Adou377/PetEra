/**
 * 打包前资源整理：静态导出产物 + 主进程 bundle + 原生依赖 组装为可分发的 dist/app。
 * 前置：已执行 `next build`（产出 out/）与 `esbuild:electron`（产出 dist/electron/）。
 *
 * 产物布局：
 *   dist/app/
 *     electron/main.mjs, preload.cjs   ← esbuild 主进程产物（含全部后端业务）
 *     renderer/**                      ← out/ 静态导出产物（生产经 app:// 协议加载）
 *     prisma/migrations/               ← 启动迁移 SQL
 *     node_modules/@libsql/**          ← 原生驱动（按目标平台/架构选择 .node 二进制）
 *     node_modules/@prisma/**          ← 运行时依赖白名单（adapter / client runtime）
 *     package.json                     ← main 指向 electron/main.mjs
 *
 * 跨平台：通过环境变量 PETERA_TARGET_PLATFORM / PETERA_TARGET_ARCH 指定目标平台/架构。
 *   未指定时默认取本机 process.platform / process.arch（保持原有行为）。
 *   原生二进制由 libsql-bins.cjs 负责解析（本机已安装 → npm 缓存 → 自动下载）。
 */
const fs = require("fs");
const path = require("path");
const {
  LIBSQL_PLATFORM_PKG,
  resolveLibsqlTargets,
  ensureLibsqlBinaries,
} = require("./libsql-bins.cjs");

const webRoot = path.resolve(__dirname, "..");
const outDir = path.join(webRoot, "dist", "app");

const PRISMA_RUNTIME_PKGS = [
  "client",
  "client-runtime-utils",
  "adapter-libsql",
  "driver-adapter-utils",
  "debug",
];

// 所有已知的平台专用包名，拷贝 @libsql 基础 JS 包时需要排除
const PLATFORM_PKG_NAMES = new Set(Object.values(LIBSQL_PLATFORM_PKG));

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
  const targetPlatform = process.env.PETERA_TARGET_PLATFORM || process.platform;
  const targetArch = process.env.PETERA_TARGET_ARCH || process.arch;
  const libsqlTargets = resolveLibsqlTargets(targetPlatform, targetArch);

  console.log(`[prepare] 目标平台：${targetPlatform}-${targetArch}（libsql: ${libsqlTargets.join(", ")}）`);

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

  // ---- @libsql：JS 包取本机安装，原生二进制按目标平台分别解析 ----
  const libsqlSrc = path.join(webRoot, "node_modules", "@libsql");
  const libsqlDest = path.join(outDir, "node_modules", "@libsql");
  fs.mkdirSync(libsqlDest, { recursive: true });

  console.log("[prepare] 复制 @libsql JS 运行时包 …");
  for (const name of fs.readdirSync(libsqlSrc)) {
    if (PLATFORM_PKG_NAMES.has(name)) continue; // 平台二进制单独处理
    const src = path.join(libsqlSrc, name);
    if (fs.statSync(src).isDirectory()) {
      copyDir(src, path.join(libsqlDest, name));
    }
  }

  const nativePkgs = ensureLibsqlBinaries(webRoot, libsqlTargets);
  for (const { pkgName, dir } of nativePkgs) {
    console.log(`[prepare] 注入 @libsql/${pkgName} 原生二进制 …`);
    copyDir(dir, path.join(libsqlDest, pkgName));
  }

  for (const pkg of PRISMA_RUNTIME_PKGS) {
    const src = path.join(webRoot, "node_modules", "@prisma", pkg);
    if (!fs.existsSync(src)) throw new Error(`缺少 @prisma/${pkg} 依赖`);
    console.log(`[prepare] 复制 node_modules/@prisma/${pkg} …`);
    copyDir(src, path.join(outDir, "node_modules", "@prisma", pkg));
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(webRoot, "package.json"), "utf8"));
  const installedVersion = (name) =>
    JSON.parse(fs.readFileSync(path.join(webRoot, "node_modules", ...name.split("/"), "package.json"), "utf8")).version;

  // 声明 dist/app 实际携带的依赖：electron-builder 的依赖收集器优先在 appDir 内解析，
  // 否则会回退到项目根 node_modules，把本机平台的 @libsql 二进制打进目标平台安装包。
  const dependencies = {
    "@libsql/client": installedVersion("@libsql/client"),
  };
  for (const { pkgName, version } of nativePkgs) {
    dependencies[`@libsql/${pkgName}`] = version;
  }
  for (const name of PRISMA_RUNTIME_PKGS) {
    dependencies[`@prisma/${name}`] = installedVersion(`@prisma/${name}`);
  }

  const appPackageJson = {
    name: "pet-manager-desktop",
    productName: "宠纪 PetEra",
    version: pkg.version || "0.1.0",
    description: "宠纪 PetEra · 宠物店经营管理后台（桌面客户端，支持云端协同与单机使用）",
    main: "electron/main.mjs",
    private: true,
    author: pkg.author || "",
    dependencies,
  };
  fs.writeFileSync(
    path.join(outDir, "package.json"),
    JSON.stringify(appPackageJson, null, 2),
    "utf8"
  );

  // 健康检查（按目标平台校验，而非本机平台）
  const required = [
    "electron/main.mjs",
    "electron/preload.cjs",
    "renderer/index.html",
    "prisma/migrations",
    "node_modules/@prisma/client/package.json",
  ];
  for (const { pkgName } of nativePkgs) {
    required.push(`node_modules/@libsql/${pkgName}/index.node`);
  }
  for (const rel of required) {
    const p = path.join(outDir, rel);
    if (!fs.existsSync(p)) {
      const hint = rel.startsWith("node_modules/@libsql/")
        ? `（提示：目标平台原生二进制未就绪，请检查 npm registry 是否可访问）`
        : "";
      throw new Error(`整理后缺少关键文件：${rel}${hint}`);
    }
  }

  // 桌面产物守卫：禁止混入联网版 PostgreSQL Client / Adapter
  for (const rel of ["electron/main.mjs", "package.json"]) {
    const content = fs.readFileSync(path.join(outDir, rel), "utf8");
    for (const token of ["generated/prisma-pg", "@prisma/adapter-pg", "PrismaPg"]) {
      if (content.includes(token)) {
        throw new Error(`整理后桌面产物 ${rel} 混入联网版 PG 依赖（${token}）`);
      }
    }
  }

  console.log("[prepare] 完成 →", outDir);
}

main();
