import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/providers/auth-provider";
import { OfflineProvider } from "@/providers/offline-provider";
import { ThemeProvider } from "@/providers/theme-provider";
import { WindowCloseProvider } from "@/providers/window-close-provider";
import { TitleBar } from "@/components/layout/titlebar";
import { THEME_INIT_SCRIPT } from "@/lib/theme/inline-script";

export const metadata: Metadata = {
  title: "宠纪 PetEra",
  description:
    "宠纪 PetEra · 面向宠物店的会员、宠物、服务、商品、订单、套餐、寄养与预约一体化经营管理后台",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full antialiased" suppressHydrationWarning>
      <head>
        {/* 首帧防闪：在绘制前按存储快照写好 .dark 与主题色变量（详见 lib/theme/inline-script.ts） */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col pt-[var(--titlebar-h,0px)]">
        <TitleBar />
        <ThemeProvider>
          {/* 常驻关闭协调器：把"关闭应用"转成应用内确认弹窗，避免系统原生弹窗 */}
          <WindowCloseProvider>
            <AuthProvider>
              <OfflineProvider>{children}</OfflineProvider>
            </AuthProvider>
          </WindowCloseProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
