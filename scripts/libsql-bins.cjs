/**
 * 跨平台 @libsql 原生二进制解析器。
 *
 * 背景：@libsql 的 .node 二进制按「平台 + 架构」拆成独立 npm 包，
 * `npm install` 只会安装当前机器的那一个。要在 Windows 上打 ARM Mac 包，
 * 必须先把目标平台的二进制准备好，再交给 electron-prepare 拷进 dist/app。
 *
 * 解析优先级：
 *   1. node_modules/@libsql/<pkg>/index.node（目标平台恰好就是本机 / 已手动安装）
 *   2. node_modules/.cache/libsql-native/<pkg>/index.node（之前下载过，离线可复用）
 *   3. 通过 `npm pack @libsql/<pkg>@<version>` 从 npm registry 下载并缓存
 *
 * 版本号直接取 node_modules/libsql/package.json，保证与运行时加载器一致。
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { execFileSync } = require("child_process");

// platform-arch → @libsql/<pkg>
// 与 @neon-rs/load currentTarget() 的取值保持一致
const LIBSQL_PLATFORM_PKG = {
  "win32-x64": "win32-x64-msvc",
  "win32-arm64": "win32-arm64-msvc",
  "darwin-x64": "darwin-x64",
  "darwin-arm64": "darwin-arm64",
  "linux-x64": "linux-x64-gnu",
  "linux-arm64": "linux-arm64-gnu",
};

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

/**
 * 把 (platform, arch) 展开成需要打包的 neon target 列表。
 * darwin + universal 需要同时携带 x64 与 arm64 两份二进制。
 */
function resolveLibsqlTargets(platform, arch) {
  if (platform === "darwin" && arch === "universal") {
    return ["darwin-x64", "darwin-arm64"];
  }
  const key = `${platform}-${arch}`;
  if (!LIBSQL_PLATFORM_PKG[key]) {
    throw new Error(
      `不支持的 libsql 目标平台：${key}。支持：${Object.keys(LIBSQL_PLATFORM_PKG).join(", ")}（darwin 额外支持 universal）`
    );
  }
  return [key];
}

/** 极简 tar 解包：只保留普通文件，去掉 tarball 的 package/ 前缀 */
function extractTgz(tgzPath, destDir) {
  const tar = zlib.gunzipSync(fs.readFileSync(tgzPath));
  let offset = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    // 全 0 表示归档结束
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) { allZero = false; break; }
    }
    if (allZero) break;

    const strip = (buf) => buf.toString("utf8").replace(/\0.*$/, "").trim();
    let name = strip(header.subarray(0, 100));
    const prefix = strip(header.subarray(345, 500));
    if (prefix) name = `${prefix}/${name}`;

    const size = parseInt(strip(header.subarray(124, 136)), 8) || 0;
    const type = String.fromCharCode(header[156]);
    const data = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;

    // '0' 和 '\0' 都是普通文件；'x'/'g' 是 pax 扩展头，跳过
    if (type !== "0" && type !== "\0") continue;

    let rel = name.replace(/^package\//, "");
    if (!rel || rel.startsWith("../") || rel.includes("/../")) continue;

    const dest = path.join(destDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
}

function npmPack(spec, destDir) {
  // npm pack 会忽略 os/cpu 限制，直接下载对应平台的 tarball。
  // Windows 下 npm 是批处理脚本，必须走 shell 执行。
  const args = ["pack", spec, "--pack-destination", JSON.stringify(destDir), "--silent"];
  execFileSync(npmCmd, args, {
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
  const tgz = fs.readdirSync(destDir).filter((f) => f.endsWith(".tgz"));
  if (!tgz.length) throw new Error(`npm pack ${spec} 未产出 tgz`);
  return path.join(destDir, tgz[tgz.length - 1]);
}

/**
 * 确保目标平台二进制可用。
 * @returns {{target:string, pkgName:string, dir:string, version:string}[]}
 */
function ensureLibsqlBinaries(root, targets) {
  const libsqlPkgPath = path.join(root, "node_modules", "libsql", "package.json");
  if (!fs.existsSync(libsqlPkgPath)) {
    throw new Error(`缺少 ${libsqlPkgPath}，请先执行 npm install`);
  }
  const version = JSON.parse(fs.readFileSync(libsqlPkgPath, "utf8")).version;

  return targets.map((target) => {
    const pkgName = LIBSQL_PLATFORM_PKG[target];
    if (!pkgName) throw new Error(`未知 libsql 目标：${target}`);

    const installed = path.join(root, "node_modules", "@libsql", pkgName);
    if (fs.existsSync(path.join(installed, "index.node"))) {
      console.log(`[libsql] ${target} 使用已安装依赖 → ${installed}`);
      return { target, pkgName, dir: installed, version };
    }

    const cacheDir = path.join(root, "node_modules", ".cache", "libsql-native", pkgName);
    if (fs.existsSync(path.join(cacheDir, "index.node"))) {
      console.log(`[libsql] ${target} 使用本地缓存 → ${cacheDir}`);
      return { target, pkgName, dir: cacheDir, version };
    }

    const spec = `@libsql/${pkgName}@${version}`;
    console.log(`[libsql] ${target} 未安装，正在下载 ${spec} …`);
    fs.mkdirSync(cacheDir, { recursive: true });
    const tgz = npmPack(spec, cacheDir);
    try {
      extractTgz(tgz, cacheDir);
    } finally {
      fs.rmSync(tgz, { force: true });
    }

    if (!fs.existsSync(path.join(cacheDir, "index.node"))) {
      throw new Error(`${spec} 解包后未找到 index.node`);
    }
    console.log(`[libsql] ${target} 已缓存 → ${cacheDir}`);
    return { target, pkgName, dir: cacheDir, version };
  });
}

module.exports = {
  LIBSQL_PLATFORM_PKG,
  resolveLibsqlTargets,
  ensureLibsqlBinaries,
};
