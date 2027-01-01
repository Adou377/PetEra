import type { NextConfig } from "next";

// Next 16 dev 对带 Origin 的 <script crossorigin> 静态块执行 allowedDevOrigins 校验；
// 本机 localhost / 127.0.0.1 必须默认放行，否则浏览器水合失败、登录表单退化为原生 GET 提交。
// 局域网访问通过 DEV_ORIGINS（逗号分隔主机名）追加，避免硬编码内网 IP。
// 示例 .env.local：DEV_ORIGINS=192.168.5.3,10.0.0.5
const devOrigins = Array.from(
  new Set([
    "localhost",
    "127.0.0.1",
    ...(process.env.DEV_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ])
);

const nextConfig: NextConfig = {
  // Electron 桌面端：仅静态导出（纯 HTML/CSS/JS），生产由 app:// 自定义协议加载，无 HTTP 服务器
  output: "export",
  // 每个路由导出为 <route>/index.html
  trailingSlash: true,
  // app:// 虚拟源拥有标准 origin，使用默认 /_next/ 绝对前缀；
  // 自定义协议见 electron/src/main.ts 的 registerAppProtocol
  // 桌面端无外网图片优化需求，关闭以避免 sharp 原生依赖
  images: {
    unoptimized: true,
  },
  // 桌面端界面紧凑，Next 开发角标会压住侧边栏底部入口，开发模式下隐藏
  devIndicators: false,
  allowedDevOrigins: devOrigins,
};

export default nextConfig;
