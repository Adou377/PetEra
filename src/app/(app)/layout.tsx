import { AppShell } from "@/components/layout/app-shell";
import { OfflineBanner } from "@/components/layout/offline-banner";
import { Toaster } from "@/components/ui/sonner";
import { AuthGuard } from "@/providers/auth-provider";

export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // 静态导出下客户端守卫（原服务端 requireAuth 随 SSR 移除）
  return (
    <AuthGuard>
      <OfflineBanner />
      <AppShell>{children}</AppShell>
      <Toaster richColors position="top-center" />
    </AuthGuard>
  );
}
