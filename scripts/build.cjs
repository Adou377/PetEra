/**
 * 跨平台 Electron 打包编排脚本。
 *
 * 用法：
 *   node scripts/build.cjs <target> [选项]
 *   node scripts/build.cjs --platform darwin --arch arm64 [选项]
 *
 * 预设 target：
 *   win / win-x64       Windows x64（NSIS）
 *   win-arm64           Windows ARM64（NSIS）
 *   mac-intel / mac-x64 Intel Mac（dmg + zip）
 *   mac-arm / mac-arm64 Apple Silicon Mac（dmg + zip）
 *   mac-universal       macOS 通用包（x64 + arm64）
 *   linux-x64 / linux-arm64
 *   all                 连续构建 win-x64、mac-x64、mac-arm64
 *
 * 选项：
 *   --dir               electron-builder 只产出解包目录，不生成安装包（便于快速验证）
 *   --skip-next         跳过 next build（复用已有 out/）
 *   -- <extra args>     「--」之后的参数原样透传给 electron-builder
 *
 * 关键设计：
 *   - 通过 PETERA_TARGET_PLATFORM / PETERA_TARGET_ARCH 告诉 prepare 脚本目标平台，
 *     由 libsql-bins.cjs 解析/下载对应架构的原生二进制（prebuild，无需目标机编译）。
 *   - 不使用本地 electronDist，让 electron-builder 下载目标平台/架构的 Electron。
 *   - macOS 目标需在 macOS 主机上构建（electron-builder 的限制）；Windows 主机仅支持 win-* 目标。
 */
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

const PRESETS = {
  win: { platform: "win32", arch: "x64", eb: ["--win", "--x64"] },
  "win-x64": { platform: "win32", arch: "x64", eb: ["--win", "--x64"] },
  "win-arm64": { platform: "win32", arch: "arm64", eb: ["--win", "--arm64"] },
  "mac-intel": { platform: "darwin", arch: "x64", eb: ["--mac", "--x64"] },
  "mac-x64": { platform: "darwin", arch: "x64", eb: ["--mac", "--x64"] },
  "mac-arm": { platform: "darwin", arch: "arm64", eb: ["--mac", "--arm64"] },
  "mac-arm64": { platform: "darwin", arch: "arm64", eb: ["--mac", "--arm64"] },
  "mac-universal": { platform: "darwin", arch: "universal", eb: ["--mac", "--universal"] },
  "linux-x64": { platform: "linux", arch: "x64", eb: ["--linux", "--x64"] },
  "linux-arm64": { platform: "linux", arch: "arm64", eb: ["--linux", "--arm64"] },
};

function parseArgs(argv) {
  const opts = { target: null, platform: null, arch: null, dir: false, skipNext: false, extra: [] };
  let i = 0;
  while (i < argv.length) {
    const a = argv[i];
    if (a === "--dir") { opts.dir = true; i++; continue; }
    if (a === "--skip-next") { opts.skipNext = true; i++; continue; }
    if (a === "--") { opts.extra = argv.slice(i + 1); break; }
    if (a === "--target") { opts.target = argv[++i]; i++; continue; }
    if (a.startsWith("--target=")) { opts.target = a.slice("--target=".length); i++; continue; }
    if (a === "--platform") { opts.platform = argv[++i]; i++; continue; }
    if (a.startsWith("--platform=")) { opts.platform = a.slice("--platform=".length); i++; continue; }
    if (a === "--arch") { opts.arch = argv[++i]; i++; continue; }
    if (a.startsWith("--arch=")) { opts.arch = a.slice("--arch=".length); i++; continue; }
    if (!a.startsWith("-") && !opts.target) { opts.target = a; i++; continue; }
    throw new Error(`无法识别的参数：${a}`);
  }
  return opts;
}

function resolveTarget(opts) {
  if (opts.target === "all") {
    return ["win-x64", "mac-x64", "mac-arm64"];
  }
  if (opts.target) {
    const preset = PRESETS[opts.target];
    if (!preset) throw new Error(`未知 target：${opts.target}。可选：${Object.keys(PRESETS).join(", ")}、all`);
    return [opts.target];
  }
  if (opts.platform && opts.arch) {
    const name = `${opts.platform}-${opts.arch}`;
    PRESETS[name] = { platform: opts.platform, arch: opts.arch, eb: [`--${opts.platform === "win32" ? "win" : opts.platform === "darwin" ? "mac" : "linux"}`, `--${opts.arch}`] };
    return [name];
  }
  throw new Error("请指定 target（如 mac-arm64）或 --platform / --arch");
}

function run(cmd, args, env = {}) {
  const quotedCmd = /\s/.test(cmd) ? JSON.stringify(cmd) : cmd;
  const quoted = args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a));
  const res = spawnSync(quotedCmd, quoted, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`命令执行失败（exit ${res.status}）：${cmd} ${args.join(" ")}`);
}

function buildOne(name, opts) {
  const cfg = PRESETS[name];
  const label = `${cfg.platform}-${cfg.arch}`;
  console.log(`\n========== 开始打包：${name} (${label}) ==========`);

  // electron-builder 只能在对应平台上构建 macOS 目标（签名 / dmg / lipo 依赖 macOS 工具链）
  if (cfg.platform === "darwin" && process.platform !== "darwin") {
    throw new Error(
      `macOS 目标（${name}）必须在 macOS 主机上构建。\n` +
      `  当前主机：${process.platform}-${process.arch}\n` +
      `  如需跨架构，请在 macOS 上执行：npm run build:mac-arm / build:mac-intel / build:mac-universal`
    );
  }

  const env = {
    PETERA_TARGET_PLATFORM: cfg.platform,
    PETERA_TARGET_ARCH: cfg.arch,
  };

  if (!opts.skipNext) {
    run(npmCmd, ["run", "clean:next"], env);
    run(npmCmd, ["run", "build"], env);
  } else {
    console.log("[build] 跳过 next build，复用现有 out/");
  }
  run(npmCmd, ["run", "esbuild:electron"], env);
  run(process.execPath, [path.join(root, "scripts", "electron-prepare.cjs")], env);

  // 每个目标独立输出目录，避免清理旧产物时遇到文件占用
  const ebArgs = [
    ...cfg.eb,
    ...(opts.dir ? ["--dir"] : []),
    `-c.directories.output=release/build/${name}`,
    ...opts.extra,
  ];
  const ebBin = path.join(
    root,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "electron-builder.cmd" : "electron-builder"
  );
  console.log(`[build] electron-builder ${ebArgs.join(" ")}`);
  run(ebBin, ebArgs, env);

  console.log(`========== 打包完成：${name} ==========`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targets = resolveTarget(opts);
  for (const name of targets) {
    buildOne(name, opts);
  }
}

try {
  main();
} catch (e) {
  console.error("[build] 失败：", e.message || e);
  process.exit(1);
}
