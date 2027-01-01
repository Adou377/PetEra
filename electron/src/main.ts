// 宠纪 PetEra · Electron 主进程（静态导出 + IPC 架构）
//
// 生产模式：
//   - 渲染进程为静态导出产物 renderer/，经自定义特权协议 app:// 加载（无 HTTP 服务器、不用 file://）
//   - 数据/认证/业务逻辑全部在主进程（Prisma + better-auth + 迁移/seed/提醒扫描）
//   - 数据库（SQLite 主库）与 betterAuthSecret 持久化在 userData/
// 开发模式（!app.isPackaged）：
//   - 不加载静态产物，直接加载 next dev（npm run electron:dev）监听的 localhost:3000
//   - 同一套 IPC 后端全量可用（数据写 prisma/dev.db）
import { app, BrowserWindow, shell, dialog, Menu, protocol, net as electronNet, ipcMain } from "electron";
import path from "node:path";
import fs from "node:fs";
import net from "node:net";
import crypto from "node:crypto";
import type { DatabaseConfig } from "../backend/runtime";

// Trae / VS Code 等 IDE 终端会注入 ELECTRON_FORCE_IS_PACKAGED=true，强制 app.isPackaged 返回 true，
// 开发启动因此误入生产分支，加载不存在的 app:// 静态产物（白屏 Not Found）。在读取 isPackaged 前清掉。
delete process.env.ELECTRON_FORCE_IS_PACKAGED;

// ELECTRON_EMBEDDED=1 用于未打包时本地验证生产路径（配合 PM_APP_PATH 指向 dist/app 装配目录）。
// 仅当装配目录内确实存在 renderer/index.html 才走生产路径：否则残留的环境变量会让开发启动
// 去项目根找 renderer/，app:// 协议兜底返回纯文本 "Not Found"（整页白屏 Not Found）。
const embeddedAppRoot = process.env.PM_APP_PATH || app.getAppPath();
const forceEmbedded =
  process.env.ELECTRON_EMBEDDED === "1" &&
  fs.existsSync(path.join(embeddedAppRoot, "renderer", "index.html"));
const isDev = !app.isPackaged && !forceEmbedded;
const DEV_SERVER_URL = process.env.DEV_SERVER_URL || "http://localhost:3000";

// 自定义特权协议：生产环境用 app:// 虚拟源加载静态导出产物。
// file:// 下 Next 的绝对路径（RSC payload、/_next 资源）会被解析到盘符根，
// 导致客户端路由跳转失败；标准 app:// 源拥有正常的 origin，路径按 renderer/ 根解析。
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

// 冒烟自检/排查用：隔离 userData 目录（不影响真实数据）
if (process.env.PM_USER_DATA) {
  app.setPath("userData", process.env.PM_USER_DATA);
}

let mainWindow: BrowserWindow | null = null;

// ---------------------------------------------------------------------------
// 关闭协商（避免 Chromium 原生 beforeunload 系统弹窗）
// ---------------------------------------------------------------------------

/** 用户已在应用内确认关闭，允许真正关闭窗口 */
let closeConfirmed = false;
/** 渲染进程应答关闭请求的兜底定时器：超时仍未应答则强制关闭，避免窗口关不掉 */
let closeAckTimer: ReturnType<typeof setTimeout> | null = null;

function clearCloseAckTimer(): void {
  if (closeAckTimer) {
    clearTimeout(closeAckTimer);
    closeAckTimer = null;
  }
}

/**
 * 询问渲染进程是否允许关闭。
 * 渲染进程收到后用应用内弹窗确认，确认后回传 win:confirm-close 放行；
 * 若渲染进程未应答（未挂载/未监听），超时后强制关闭。
 */
function requestRendererClose(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  win.webContents.send("win:close-requested");
  clearCloseAckTimer();
  closeAckTimer = setTimeout(() => {
    closeAckTimer = null;
    closeConfirmed = true;
    const target = BrowserWindow.getAllWindows()[0];
    if (target && !target.isDestroyed()) target.close();
  }, 5000);
}

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

/** 跨平台绝对路径 → libsql 可识别的 file: URL（Windows: file:///C:/...；POSIX: file:///...） */
function toFileUrl(absPath: string): string {
  const normalized = path.resolve(absPath).replace(/\\/g, "/");
  return normalized.startsWith("/")
    ? `file://${normalized}`
    : `file:///${normalized}`;
}

/**
 * 读取/初始化 userData/config.json（持久化 BETTER_AUTH_SECRET 与云端 API 地址）。
 */
type PersistedConfig = {
  betterAuthSecret?: string;
  cloudApiUrl?: string;
};

function ensureConfig(configFile: string): PersistedConfig {
  let cfg: Record<string, unknown> = {};
  try {
    if (fs.existsSync(configFile)) {
      cfg = JSON.parse(fs.readFileSync(configFile, "utf8"));
    }
  } catch {
    cfg = {};
  }
  let dirty = false;
  if (!cfg.betterAuthSecret) {
    cfg.betterAuthSecret = crypto.randomBytes(32).toString("base64");
    dirty = true;
  }
  if (dirty) {
    fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2), "utf8");
  }
  return {
    betterAuthSecret: cfg.betterAuthSecret as string | undefined,
    cloudApiUrl: typeof cfg.cloudApiUrl === "string" ? cfg.cloudApiUrl : undefined,
  };
}

/**
 * 解析云端 API 基址（桌面端云端模式）：
 * config.json `cloudApiUrl` > 环境变量 PETERA_CLOUD_API_URL > 未打包开发默认 http://127.0.0.1:3001。
 * 打包产物未配置时留空：云端信道会返回明确的「未配置云端 API 地址」提示，不静默落到本地库。
 */
function resolveCloudApiUrl(cfg: PersistedConfig): string {
  const fromCfg = (cfg.cloudApiUrl ?? "").trim();
  const fromEnv = (process.env.PETERA_CLOUD_API_URL ?? "").trim();
  if (fromCfg) return fromCfg;
  if (fromEnv) return fromEnv;
  if (!app.isPackaged) return "http://127.0.0.1:3001";
  return "";
}

/** 启动配置（供 preload 同步读取，渲染层据此同步选择传输层） */
let launchCloudApiUrl = "";

/** 解析数据源：固定使用 userData 下的本地 SQLite 文件 */
function resolveDatabase(dbFile: string): { database: DatabaseConfig; dbFile: string } {
  return {
    database: { url: toFileUrl(dbFile) },
    dbFile,
  };
}

/** 轮询等待本地 TCP 端口可连接（next dev 就绪检测） */
function waitForPort(port: number, timeoutMs = 120000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const socket = net.connect({ port, host: "127.0.0.1" });
      socket.once("connect", () => {
        socket.end();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error(`等待本地服务 ${port} 超时`));
        else setTimeout(tick, 300);
      });
    };
    tick();
  });
}

// ---------------------------------------------------------------------------
// 后端初始化 + 启动链
// ---------------------------------------------------------------------------

async function strapBackend(opts: {
  database: DatabaseConfig;
  dbFile?: string;
  secret?: string;
  configFile?: string;
  cloudApiUrl?: string;
  demo: boolean;
}) {
  const { initRuntime } = await import("../backend/runtime");
  initRuntime({
    database: opts.database,
    dbFile: opts.dbFile,
    secret: opts.secret,
    baseURL: "http://localhost",
    configFile: opts.configFile,
    cloudApiUrl: opts.cloudApiUrl,
  });
  // 本地库已绑定云端租户（D-10）时，必须在启动链（seed / 提醒扫描等）之前生效，
  // 否则启动期查询会落回默认租户 "local-store"。
  const { registerCredentialIpc, getLocalBinding } = await import("../backend/credential-service");
  const { setLocalTenantBinding } = await import("@/lib/tenant-db");
  setLocalTenantBinding(getLocalBinding()?.storeId ?? null);
  const { runStartup } = await import("../backend/startup");
  await runStartup({ demo: opts.demo });
  const { registerAll } = await import("../backend/register");
  registerAll();
  const { setupIpc } = await import("./ipc");
  const authService = await import("../backend/auth-service");
  setupIpc(authService.verifyToken);
  registerCredentialIpc();
}

// ---------------------------------------------------------------------------
// 窗口
// ---------------------------------------------------------------------------

/** 自绘标题栏的窗口控制信道（渲染进程 titlebar.tsx 通过 preload 调用，不走业务鉴权） */
function registerWindowControls(): void {
  const winOf = (sender: Electron.WebContents) => BrowserWindow.fromWebContents(sender);

  ipcMain.handle("win:minimize", (event) => {
    winOf(event.sender)?.minimize();
  });

  ipcMain.handle("win:toggle-maximize", (event) => {
    const win = winOf(event.sender);
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });

  ipcMain.handle("win:close", (event) => {
    winOf(event.sender)?.close();
  });

  // 放行关闭：渲染进程已在应用内确认（见 requestRendererClose）
  ipcMain.handle("win:confirm-close", (event) => {
    clearCloseAckTimer();
    const win = winOf(event.sender);
    if (!win) return;
    closeConfirmed = true;
    win.close();
  });

  // 渲染进程应答关闭请求（在线），取消兜底强制关闭
  ipcMain.on("win:close-ack", () => {
    clearCloseAckTimer();
  });

  ipcMain.handle("win:is-maximized", (event) => winOf(event.sender)?.isMaximized() ?? false);

  // preload 同步读取启动配置（云端 API 基址）：渲染层需要同步决定走 IPC 还是 HTTP
  ipcMain.on("petera:launch-config", (event) => {
    event.returnValue = { cloudApiUrl: launchCloudApiUrl };
  });
}

function createWindow(target: string, loadFileMode: boolean) {
  const preloadPath = isDev
    ? path.join(app.getAppPath(), "dist", "electron", "preload.cjs")
    : path.join(appRootOfProd(), "electron", "preload.cjs");

  // 新窗口：重置关闭协商状态
  closeConfirmed = false;
  clearCloseAckTimer();

  // 收银台三栏布局（目录 1fr + 已选清单 360 + 结算 320），加侧边栏/内边距后需约 1366px；
  // 经营看板/财务页页头需在一行内放下 tabs(6 项) + 日期控件(自定义约 330px) + 统计周期(不换行)，
  // 合计约需 1500px，故最小宽度与默认宽度取 1500
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 860,
    minWidth: 1500,
    minHeight: 700,
    title: "宠纪 PetEra",
    backgroundColor: "#f7f5f2",
    // 隐藏原生标题栏，由渲染进程自绘（src/components/layout/titlebar.tsx）
    titleBarStyle: "hidden",
    // 生产环境由 electron-builder 写入 exe 图标；开发模式显式指定品牌图标
    ...(isDev
      ? { icon: path.join(app.getAppPath(), "src", "assets", "brand", "icon-app.png") }
      : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // 原生菜单已移除：开发模式用 F12 打开 DevTools
  if (isDev) {
    mainWindow.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "F12") {
        mainWindow?.webContents.toggleDevTools();
        event.preventDefault();
      }
    });
  }

  // 外部链接交给系统浏览器，应用内导航留在窗口
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (
      targetUrl.startsWith("http://127.0.0.1") ||
      targetUrl.startsWith("http://localhost")
    ) {
      return { action: "allow" };
    }
    shell.openExternal(targetUrl);
    return { action: "deny" };
  });

  if (loadFileMode) {
    // 安全导航策略：
    // - 非 file:// 导航（外部 http(s) 链接/离站跳转）一律阻止，交给系统浏览器
    // - file:// 下未知路径（深层刷新/手输）无实体文件 → 回退入口；next/link 走 pushState 不受影响
    mainWindow.webContents.on("will-navigate", (event, url) => {
      if (!url.startsWith("file://")) {
        event.preventDefault();
        if (/^https?:/i.test(url)) {
          shell.openExternal(url);
        }
        return;
      }
      let p = url.slice("file://".length);
      // file:///C:/... → C:/...
      if (p.startsWith("/") && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
      p = decodeURIComponent(p);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return;
      event.preventDefault();
      mainWindow?.loadFile(target);
    });
  } else {
    // app:// 虚拟源：应用内导航放行；外部 http(s) 链接交给系统浏览器
    mainWindow.webContents.on("will-navigate", (event, url) => {
      if (url.startsWith("app://")) return;
      event.preventDefault();
      if (url.startsWith("http://") || url.startsWith("https://")) {
        shell.openExternal(url);
      }
    });
  }

  // 简单的加载失败兜底（首次启动偶发一次失败）
  let failCount = 0;
  mainWindow.webContents.on("did-fail-load", (_e, errorCode, errorDescription, validatedURL) => {
    if (errorCode === -3) return; // ERR_ABORTED，通常是路由内跳转，忽略
    failCount += 1;
    console.warn("[main] did-fail-load", { errorCode, errorDescription, validatedURL, failCount });
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (failCount <= 5) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (loadFileMode) mainWindow.loadFile(target);
          else mainWindow.loadURL(target);
        }
      }, 800);
    } else {
      dialog.showErrorBox(
        "页面加载失败",
        `本地资源未能正常加载（${errorDescription}）。请重启应用；若仍失败，请删除用户数据目录后重试。`
      );
    }
  });

  if (loadFileMode) {
    mainWindow.loadFile(target);
  } else {
    mainWindow.loadURL(target);
  }

  // 自绘标题栏：最大化状态变化回传渲染进程，用于切换「最大化/还原」图标
  const sendMaximizedState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("win:maximized-changed", mainWindow.isMaximized());
  };
  mainWindow.on("maximize", sendMaximizedState);
  mainWindow.on("unmaximize", sendMaximizedState);

  // 关闭拦截：先问渲染进程，由应用内弹窗确认后再真正关闭，
  // 避免 Chromium 原生 beforeunload 弹窗（操作系统样式）出现在应用内。
  mainWindow.on("close", (event) => {
    if (closeConfirmed) return;
    // 渲染进程已崩溃：无从询问，直接放行，避免窗口关不掉
    if (mainWindow?.webContents.isCrashed()) {
      closeConfirmed = true;
      return;
    }
    event.preventDefault();
    if (mainWindow) requestRendererClose(mainWindow);
  });

  // 渲染进程崩溃：无从询问用户，直接放行并关闭窗口。
  // 只置 closeConfirmed 会留下一个打不开的死窗口（用户手动关闭时才真正退出），
  // 这里主动 close()，让「崩溃 → 应用退出」一步到位，不再依赖 5 秒兜底定时器。
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    closeConfirmed = true;
    clearCloseAckTimer();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // 正常退出通常意味着窗口已被关闭，无需再关一次
    if (details.reason === "clean-exit") return;
    mainWindow.close();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function appRootOfProd(): string {
  return process.env.PM_APP_PATH || app.getAppPath();
}

/** 注册 app://bundle → renderer/ 静态资源协议（仅生产环境） */
function registerAppProtocol(appRoot: string): void {
  const rendererRoot = path.join(appRoot, "renderer");
  protocol.handle("app", (request) => {
    try {
      const url = new URL(request.url);
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      let filePath = path.normalize(path.join(rendererRoot, rel));
      if (!filePath.startsWith(rendererRoot)) {
        return new Response("Forbidden", { status: 403 });
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, "index.html");
      }
      if (!fs.existsSync(filePath)) {
        // 无扩展名深层路径按 SPA 回退入口；真实静态资源缺失返回 404
        if (path.extname(filePath)) return new Response("Not Found", { status: 404 });
        filePath = path.join(rendererRoot, "index.html");
      }
      return electronNet.fetch(toFileUrl(filePath));
    } catch (err) {
      console.error("[main] app protocol error:", err);
      return new Response("Internal Error", { status: 500 });
    }
  });
}

// ---------------------------------------------------------------------------
// 应用生命周期
// ---------------------------------------------------------------------------

/** 单实例锁：重复启动时聚焦已有窗口 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    // 自绘标题栏后原生菜单不可见，统一移除（开发模式用 F12 打开 DevTools）
    Menu.setApplicationMenu(null);
    registerWindowControls();

    try {
      if (isDev) {
        // 开发模式：等待 next dev 就绪后加载 localhost:3000；后端用默认开发库 prisma/dev.db
        const devPort = Number(new URL(DEV_SERVER_URL).port || 3000);
        await waitForPort(devPort, 120000).catch(() => {
          dialog.showErrorBox(
            "开发服务器未就绪",
            `未能连接 ${DEV_SERVER_URL}，请先确认 next dev 已启动（npm run electron:dev）。`
          );
        });
        const userData = app.getPath("userData");
        const configFile = path.join(userData, "config.json");
        const devCfg = ensureConfig(configFile);
        launchCloudApiUrl = resolveCloudApiUrl(devCfg);
        const { database, dbFile } = resolveDatabase(
          path.resolve(app.getAppPath(), "prisma", "dev.db")
        );
        await strapBackend({
          database,
          dbFile,
          secret: devCfg.betterAuthSecret,
          configFile,
          cloudApiUrl: launchCloudApiUrl,
          demo: false,
        });
        createWindow(DEV_SERVER_URL, false);
        return;
      }

      // 生产模式：主库在 userData
      const userData = app.getPath("userData");
      const configFile = path.join(userData, "config.json");
      const cfg = ensureConfig(configFile);
      launchCloudApiUrl = resolveCloudApiUrl(cfg);
      const { database, dbFile } = resolveDatabase(
        path.join(userData, "petmanager.db")
      );
      const appRoot = appRootOfProd();
      registerAppProtocol(appRoot);

      process.env.DATABASE_URL = database.url;
      process.env.PRISMA_MIGRATIONS_DIR = path.join(appRoot, "prisma", "migrations");
      // 桌面端无遥测需求
      process.env.NEXT_TELEMETRY_DISABLED = "1";

      console.log("[main] 生产模式启动", {
        dbFile,
        appRoot,
      });

      await strapBackend({
        database,
        dbFile,
        secret: cfg.betterAuthSecret,
        configFile,
        cloudApiUrl: launchCloudApiUrl,
        demo: false,
      });
      createWindow("app://bundle/index.html", false);

      // 冒烟自检（PM_SMOKE=1）：加载窗口后短暂运行即退出，用于脚本化验证生产启动
      if (process.env.PM_SMOKE === "1") {
        setTimeout(() => {
          console.log("[smoke] 生产路径启动成功（迁移/引导/窗口加载完成）");
          app.exit(0);
        }, 2500);
      }
    } catch (err) {
      console.error("[main] 启动失败：", err);
      dialog.showErrorBox(
        "启动失败",
        err instanceof Error && err.stack ? err.stack : String(err)
      );
      app.quit();
    }
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  // 退出应用（任务栏右键退出 / 系统级退出）同样走应用内确认，
  // 避免触发 Chromium 原生 beforeunload 系统弹窗。
  app.on("before-quit", (event) => {
    if (closeConfirmed) return;
    // 已经没有窗口可询问：直接放行，避免应用退不出去
    if (!mainWindow || mainWindow.isDestroyed()) return;
    event.preventDefault();
    requestRendererClose(mainWindow);
  });
}