import { DownloadPageView } from "@/components/download/download-page";
import { Toaster } from "@/components/ui/sonner";

export const metadata = {
  title: "下载桌面应用 · 宠纪 PetEra",
  description: "下载宠纪 PetEra 桌面客户端：Windows 与 macOS 多架构安装包，一个客户端支持云端协同与单机使用。",
};

export default function DownloadPage() {
  return (
    <>
      <DownloadPageView />
      <Toaster richColors position="top-center" />
    </>
  );
}
