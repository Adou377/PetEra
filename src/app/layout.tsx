import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/providers/auth-provider";
import { TitleBar } from "@/components/layout/titlebar";

export const metadata: Metadata = {
  title: "宠纪 PetEra",
  description:
    "宠纪 PetEra · 面向宠物店的会员、宠物、服务、商品、订单、套餐、寄养、预约与积分兑换一体化经营管理后台",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full antialiased" suppressHydrationWarning>
      <body className="flex min-h-full flex-col pt-[var(--titlebar-h,0px)]">
        <TitleBar />
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
