"use client";

// 协议独立路由页外壳：左上角带图标返回按钮 + 共用正文。
// 返回优先回退站内来源页；无历史可退（新标签页直达）时桌面回使用方式入口、浏览器回云端登录。
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isDesktopEnv } from "@/lib/ipc/client";
import { LEGAL_DOCS, LegalDocumentBody, type LegalDocKey } from "./legal-document";

export function LegalPage({ doc }: { doc: LegalDocKey }) {
  const router = useRouter();
  const meta = LEGAL_DOCS[doc];

  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.replace(isDesktopEnv() ? "/start" : "/cloud");
  };

  return (
    <main className="mx-auto w-full max-w-2xl bg-background px-4 pb-10 pt-6 text-body leading-relaxed">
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
      <h1 className="text-title font-semibold text-foreground">{meta.title}</h1>
      <LegalDocumentBody doc={doc} />
    </main>
  );
}
