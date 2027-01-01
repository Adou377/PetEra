// preload（sandbox 环境）：仅依赖 electron，通过 contextBridge 暴露最小桌面 API。
import { contextBridge, ipcRenderer } from "electron";

// 同步读取启动配置：渲染层需要同步决定桌面端信道走 IPC 还是云端 HTTP
const launchConfig = (() => {
  try {
    return ipcRenderer.sendSync("petera:launch-config") as { cloudApiUrl?: string } | undefined;
  } catch {
    return undefined;
  }
})();

contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  platform: process.platform,
  cloudApiUrl: launchConfig?.cloudApiUrl ?? "",
  api: {
    invoke: (channel: string, payload?: unknown) =>
      ipcRenderer.invoke("app:" + channel, payload),
  },
  // 桌面离线凭据（safeStorage 加密，数据保存在 userData；禁止明文 localStorage）
  credential: {
    status: () => ipcRenderer.invoke("credential:status"),
    load: () => ipcRenderer.invoke("credential:load"),
    clear: () => ipcRenderer.invoke("credential:clear"),
  },
  // 桌面云端会话持久化（safeStorage 加密；仅桌面端，浏览器端用 sessionStorage）
  cloudSession: {
    load: () => ipcRenderer.invoke("cloud-session:load"),
    save: (token: string) => ipcRenderer.invoke("cloud-session:save", { token }),
    clear: () => ipcRenderer.invoke("cloud-session:clear"),
  },
  // 本机一键升级联网版：主进程用 safeStorage 中设备凭据换取短期云端会话 token
  upgrade: {
    acquireToken: (input: { targetStoreId?: string }) =>
      ipcRenderer.invoke("upgrade:token", input),
  },
  // 自绘标题栏的窗口控制（见 electron/src/main.ts registerWindowControls）
  win: {
    minimize: () => ipcRenderer.invoke("win:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("win:toggle-maximize"),
    close: () => ipcRenderer.invoke("win:close"),
    // 关闭协商：主进程拦截关闭 → 渲染进程应用内确认 → 回传放行
    confirmClose: () => ipcRenderer.invoke("win:confirm-close"),
    ackCloseRequest: () => ipcRenderer.send("win:close-ack"),
    onCloseRequested: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on("win:close-requested", listener);
      return () => ipcRenderer.removeListener("win:close-requested", listener);
    },
    isMaximized: () => ipcRenderer.invoke("win:is-maximized"),
    onMaximizedChange: (callback: (maximized: boolean) => void) => {
      const listener = (_event: unknown, maximized: boolean) => callback(maximized);
      ipcRenderer.on("win:maximized-changed", listener);
      return () => ipcRenderer.removeListener("win:maximized-changed", listener);
    },
  },
});