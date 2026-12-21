/**
 * Electron 开发启动器（供 npm run electron:dev 使用）。
 *
 * 背景：Electron 系 IDE（WorkBuddy / VS Code / Trae / Cursor）的集成终端会向子进程注入
 * ELECTRON_RUN_AS_NODE=1。该变量会让 electron.exe 以「纯 Node.js 兼容模式」启动，
 * 而不是真正的 Electron 运行时。此时主进程 main.mjs 中的
 *   import { app, BrowserWindow } from "electron"
 * 会解析到 npm 包 electron 的 index.js（仅导出一个 exe 路径字符串），从而抛出
 *   SyntaxError: The requested module 'electron' does not provide an export named 'BrowserWindow'
 * 进程随即退出；concurrently -k 又会连带杀掉 next dev，表现为「dev 刚启动成功便闪退」。
 *
 * 该变量必须在 electron 启动之前从环境中清除——在主进程 main.mjs 内部删除已来不及，
 * 因为是否以 Node 模式运行是在加载主进程代码之前由 electron.exe 决定的。
 *
 * 同理清除 ELECTRON_FORCE_IS_PACKAGED（IDE 注入后会误入生产分支，main.ts 已有兜底，
 * 这里再清一次保证启动器层面也干净）。
 */
const { spawn } = require("node:child_process");

// 记录是否来自 Electron 系 IDE 的集成终端（这类终端同时会让 Chromium 沙箱初始化失败，
// 表现为 GPU 进程 exit_code=5 后 FATAL "GPU process isn't usable. Goodbye."）。
// 仅在此类环境下追加 --no-sandbox；普通终端保持默认沙箱，不做安全降级。
const fromIdeTerminal = Boolean(process.env.ELECTRON_RUN_AS_NODE);

delete process.env.ELECTRON_RUN_AS_NODE;
delete process.env.ELECTRON_FORCE_IS_PACKAGED;

// electron 包的导出始终是 electron.exe 的绝对路径，不受上述环境变量影响。
const electronPath = require("electron");

const electronArgs = [".", ...(fromIdeTerminal ? ["--no-sandbox"] : []), ...process.argv.slice(2)];
const child = spawn(electronPath, electronArgs, {
  stdio: "inherit",
  env: process.env,
  windowsHide: false,
});

child.on("error", (err) => {
  console.error("[electron-dev] 启动失败:", err);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
