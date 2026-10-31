"use client";

import { useState } from "react";
import Image from "next/image";
import { HeartHandshake } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// 收款码文件放在 public/donate/ 下，未上传时自动显示占位框
const QR_CODES = [
  { key: "wechat", label: "微信", src: "/donate/wechat.png", hint: "微信扫一扫" },
  { key: "alipay", label: "支付宝", src: "/donate/alipay.png", hint: "支付宝扫一扫" },
];

function QrCard({ label, src, hint }: { label: string; src: string; hint: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="flex flex-1 flex-col items-center gap-2 rounded-xl bg-card p-3 ring-1 ring-border/60">
      <div className="relative flex h-40 w-40 items-center justify-center overflow-hidden rounded-lg bg-secondary/40">
        {failed ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 border border-dashed border-border px-3 text-center">
            <span className="text-caption text-muted-foreground">收款码待放置</span>
            <span className="text-[11px] text-muted-foreground/70">public{src}</span>
          </div>
        ) : (
          <Image
            src={src}
            alt={`${label}收款码`}
            width={160}
            height={160}
            unoptimized
            className="h-full w-full object-contain"
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <div className="text-label font-medium text-foreground">{label}</div>
      <div className="text-[11px] text-muted-foreground">{hint}</div>
    </div>
  );
}

export function SponsorDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("sm:max-w-md")}>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
              <HeartHandshake className="h-4 w-4" />
            </span>
            <div>
              <DialogTitle>支持宠纪</DialogTitle>
              <DialogDescription>系统永久免费，赞助全凭心意</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-body leading-7 text-foreground/85">
            谢谢你愿意用宠纪经营自己的小店。如果它确实帮你省下了时间、理清了账，
            可以在这里表达一点心意。金额随心，不赞助也完全不影响任何功能与后续更新。
          </p>

          <div className="flex gap-3">
            {QR_CODES.map((code) => (
              <QrCard key={code.key} label={code.label} src={code.src} hint={code.hint} />
            ))}
          </div>

          <p className="text-center text-caption text-muted-foreground">
            扫码即可，收款码仅用于自愿赞助，不会收集任何信息。
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
