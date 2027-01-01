"use client";

// 认证页内协议浮层：不改路由、不卸载表单，关闭/返回后已填内容原样保留。
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { LEGAL_DOCS, LegalDocumentBody, type LegalDocKey } from "./legal-document";

export function LegalDialog({
  doc,
  open,
  onOpenChange,
}: {
  doc: LegalDocKey | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const meta = doc ? LEGAL_DOCS[doc] : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="wide"
        showCloseButton={false}
        aria-describedby={undefined}
        bodyClassName="gap-0 px-0 pb-0 pt-0"
      >
        {doc && meta && (
          <>
            {/* 吸顶头部：左上角返回（带图标）+ 标题，返回即关闭浮层 */}
            <div className="sticky top-0 z-20 flex shrink-0 items-center gap-2 border-b border-border/60 bg-popover px-4 py-2.5">
              <Button
                variant="text"
                size="md"
                iconOnly
                aria-label="返回"
                title="返回"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => onOpenChange(false)}
              >
                <ArrowLeft />
              </Button>
              <DialogTitle className="text-base font-semibold">{meta.title}</DialogTitle>
            </div>
            <div className="px-6 pb-6 pt-2">
              <LegalDocumentBody doc={doc} />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
