import { PageTransition } from "@/components/layout/page-transition";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { BossLetterOnboarding } from "@/components/help/letter-dialog";
import { MemberLookupProvider } from "@/providers/member-lookup-provider";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <MemberLookupProvider>
      <div className="flex h-[calc(100vh_-_var(--titlebar-h,0px))] overflow-clip">
        <Sidebar />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Topbar />
          <main className="app-scroll min-h-0 flex-1 overflow-y-auto px-[var(--gutter)] py-8 [scrollbar-gutter:stable]">
            <PageTransition>{children}</PageTransition>
          </main>
        </div>
        {/* 老板首次登录展示致用户的一封信（员工不弹） */}
        <BossLetterOnboarding />
      </div>
    </MemberLookupProvider>
  );
}
