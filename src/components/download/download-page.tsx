"use client";

// 桌面客户端下载页内容：顶部左上角返回上一页（来源入口页）；无站内历史时回登录页。
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import pkg from "../../../package.json";
import { BrandIcon } from "@/components/brand/brand-icon";
import { DownloadPanel } from "@/components/download/download-panel";
import { Button } from "@/components/ui/button";
import { DOWNLOAD_FROM_AUTH_KEY } from "@/components/download/client-download-entry";

export function DownloadPageView() {
  const router = useRouter();

  // 离开下载页即清理来源标记，避免用户用浏览器返回后下一次直达仍被误判为站内返回
  useEffect(() => {
    return () => {
      try {
        sessionStorage.removeItem(DOWNLOAD_FROM_AUTH_KEY);
      } catch {
        // 隐私模式可能禁用 storage：不影响返回逻辑
      }
    };
  }, []);

  const goBack = () => {
    let fromAuth = false;
    try {
      fromAuth = sessionStorage.getItem(DOWNLOAD_FROM_AUTH_KEY) === "1";
      sessionStorage.removeItem(DOWNLOAD_FROM_AUTH_KEY);
    } catch {
      // ignore
    }
    if (fromAuth && typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    // 直接打开或外部来源：默认回到云端登录页（登录页签）
    router.replace("/cloud");
  };

  return (
    <main className="flex min-h-[calc(100vh_-_var(--titlebar-h,0px))] items-start justify-center bg-background px-4 pt-[max(1.5rem,4vh)] pb-10">
      <div className="w-full max-w-xl">
        <div className="mb-3">
          <Button
            variant="text"
            size="md"
            iconOnly
            aria-label="返回"
            title="返回"
            className="text-muted-foreground hover:text-foreground"
            onClick={goBack}
          >
            <ArrowLeft />
          </Button>
        </div>
        <div className="w-full rounded-[20px] bg-card p-8 shadow-[var(--shadow-card)] ring-1 ring-foreground/5">
          <div className="mb-6 text-center">
            <BrandIcon className="mx-auto mb-4 h-14 w-14 select-none" />
            <h1 className="text-title font-semibold">宠纪 PetEra</h1>
            <p className="mt-1.5 text-caption text-primary-ink">宠物店经营管理 · 桌面客户端</p>
          </div>
          <DownloadPanel version={pkg.version} />
        </div>
      </div>
    </main>
  );
}
