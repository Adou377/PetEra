// preload（sandbox 环境）：仅依赖 electron，通过 contextBridge 暴露最小桌面 API。
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  platform: process.platform,
  api: {
    invoke: (channel: string, payload?: unknown) =>
      ipcRenderer.invoke("app:" + channel, payload),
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