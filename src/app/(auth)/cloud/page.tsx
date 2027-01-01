import { Suspense } from "react";
import { CloudAuthPanel } from "@/components/auth/cloud-auth-panel";
import { BrandIcon } from "@/components/brand/brand-icon";
import { AuthCrossEntryLinks } from "@/components/auth/auth-entry-links";
import { ClientDownloadEntry } from "@/components/download/client-download-entry";
import { Toaster } from "@/components/ui/sonner";

export const metadata = {
  title: "云端模式 · 宠纪 PetEra",
};

export default function CloudAuthPage() {
  return (
    <>
      <main className="flex min-h-[calc(100vh_-_var(--titlebar-h,0px))] items-start justify-center bg-background px-4 pt-[max(2rem,12vh)] pb-8">
        <div className="w-full max-w-sm rounded-[20px] bg-card p-8 shadow-[var(--shadow-card)] ring-1 ring-foreground/5">
          <div className="mb-6 text-center">
            <BrandIcon className="mx-auto mb-4 h-14 w-14 select-none" />
            <h1 className="text-title font-semibold">云端模式</h1>
            <p className="mt-1.5 text-caption text-primary-ink">多老板共管 · 多门店切换</p>
          </div>
          <Suspense>
            <CloudAuthPanel />
          </Suspense>
          <div className="mt-5 text-center">
            <AuthCrossEntryLinks current="cloud" />
          </div>
          {/* 浏览器端显示桌面客户端下载入口；桌面端不渲染（本机已是客户端） */}
          <ClientDownloadEntry />
        </div>
      </main>
      <Toaster richColors position="top-center" />
    </>
  );
}
