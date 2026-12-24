"use client";

import { useEffect, useState } from "react";
import { Dog, UserRound, LogOut, History, CalendarDays } from "lucide-react";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getCheckOutData } from "@/app/(app)/boarding/actions";
import type { CheckOutData, CageView } from "@/app/(app)/boarding/actions";
import { centsToYuanInput } from "@/lib/format";

export function BoardingDetailSheet({
  cage,
  open,
  onOpenChange,
  onCheckOut,
  onViewRecords,
  onStale,
}: {
  cage: CageView | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCheckOut: (boardingId: string) => void;
  onViewRecords: (boardingId: string) => void;
  onStale: () => void;
}) {
  const [rawData, setRawData] = useState<CheckOutData | null>(null);
  const boardingId = cage?.occupant?.boardingId ?? null;

  useEffect(() => {
    if (!open || !boardingId) return;
    let cancelled = false;
    getCheckOutData(boardingId).then((r) => {
      if (cancelled) return;
      if (!r.ok) {
        toast.error(r.error);
        onOpenChange(false);
        onStale();
        return;
      }
      setRawData(r.data);
    }).catch(() => {
      if (!cancelled) {
        toast.error("加载在住详情失败");
        onOpenChange(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, boardingId, onOpenChange, onStale]);

  const data = open && boardingId ? rawData : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="md">
        <SheetHeader>
          <SheetTitle>在住详情 · {cage?.code ?? ""}</SheetTitle>
          <SheetDescription>
            {data ? `寄养单号 ${data.boardingNo}` : "加载中…"}
          </SheetDescription>
        </SheetHeader>

        {data && cage && (
          <div className="flex flex-col gap-4 px-4 pb-2">
            <div className="rounded-xl border border-border/60 bg-muted/40 p-3">
              <div className="flex items-center gap-2">
                <Dog className="h-4 w-4 shrink-0 text-info" aria-hidden="true" />
                <span className="text-body font-semibold text-foreground">{data.petName}</span>
              </div>
              <div className="mt-1 flex items-center gap-1 text-caption text-muted-foreground">
                <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>主人：{data.memberName}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <DetailRow label="入住时间" value={formatDateTime(data.checkInAt)} />
              <DetailRow label="预计离店" value={formatDateTime(data.expectedCheckOutAt)} />
              <DetailRow label="本单日价（快照）" value={`¥${Number(data.dailyRate.toFixed(2))}/天`} />
              <DetailRow label="已收押金" value={`¥${Number(data.deposit.toFixed(2))}`} />
              <DetailRow label="当前挂牌价" value={`¥${centsToYuanInput(cage.dailyRateCents)}/天`} />
              <DetailRow label="笼位规格" value={`${SIZE_LABEL[cage.size]}笼`} />
            </div>

            {Math.round(data.dailyRate * 100) !== cage.dailyRateCents && (
              <div className="rounded-lg border border-border/60 bg-secondary/60 px-3 py-2 text-caption text-muted-foreground">
                笼位挂牌价已调整，本单仍按入住时的日价快照计费。
              </div>
            )}

            <div className="rounded-xl border border-border/60 p-3">
              <div className="flex items-center gap-1 text-label font-medium text-muted-foreground">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                喂食 / 用药叮嘱
              </div>
              <p className="mt-1 text-body text-foreground">
                {data.feedingNotes || <span className="text-muted-foreground">无</span>}
              </p>
              <div className="mt-3 text-label font-medium text-muted-foreground">紧急联系人</div>
              <p className="mt-1 text-body text-foreground">
                {data.emergencyContact || <span className="text-muted-foreground">无</span>}
              </p>
            </div>

            <div className="flex items-center gap-2 text-caption text-muted-foreground">
              <Badge className="rounded-md bg-success/10 text-success">在住</Badge>
              <span>离店登记将关单、释放笼位并生成待结算单，结算统一在收银台完成。</span>
            </div>
          </div>
        )}

        <SheetFooter className="border-t border-border/60">
          <Button
            className="w-full"
            disabled={!data}
            onClick={() => data && onCheckOut(data.boardingId)}
          >
            <LogOut className="h-4 w-4" />
            离店登记
          </Button>
          <Button
            variant="outline"
            className="w-full"
            disabled={!data}
            onClick={() => data && onViewRecords(data.boardingId)}
          >
            <History className="h-4 w-4" />
            查看寄养记录
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

const SIZE_LABEL: Record<string, string> = { LARGE: "大", MEDIUM: "中", SMALL: "小" };

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border/60 px-3 py-2">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className="mt-0.5 tabular text-body font-medium text-foreground">{value}</div>
    </div>
  );
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
