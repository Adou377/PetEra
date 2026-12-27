"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Dog, UserRound, CalendarDays, Wrench } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatCard } from "@/components/ui/stat-card";
import { FormActions } from "@/components/ui/form-actions";
import { toast } from "sonner";
import { springDefault } from "@/lib/design/motion";
import { dateKey } from "@/lib/date";
import { centsToYuanInput } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getSettings } from "@/app/(app)/settings/actions";
import {
  listCages,
  getBoardingSummary,
  createCage,
  updateCage,
  updateCageStatus,
} from "@/app/(app)/boarding/actions";
import type { CageView, BoardingSummary, CageSize } from "@/app/(app)/boarding/actions";

const SIZE_LABEL: Record<CageSize, string> = { LARGE: "大", MEDIUM: "中", SMALL: "小" };
const SIZE_ORDER = ["SMALL", "MEDIUM", "LARGE"] as const;

const STATUS_META: Record<
  CageView["status"],
  { label: string; cls: string; icon?: React.ReactNode }
> = {
  FREE: { label: "空闲", cls: "bg-success/10 text-success" },
  OCCUPIED: { label: "占用", cls: "bg-info/15 text-info" },
  MAINTENANCE: { label: "维修", cls: "bg-secondary text-muted-foreground", icon: <Wrench className="h-3 w-3" /> },
};

export function CageBoard({
  refreshKey = 0,
  onCreateCage,
  onEditCage,
  onCardClick,
}: {
  refreshKey?: number;
  onCreateCage: () => void;
  onEditCage: (cage: CageView) => void;
  onCardClick: (cage: CageView) => void;
}) {
  const [cages, setCages] = useState<CageView[] | null>(null);
  const [summary, setSummary] = useState<BoardingSummary | null>(null);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const [c, s] = await Promise.all([listCages(), getBoardingSummary()]);
      setCages(c);
      setSummary(s);
    });
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (cages === null || summary === null) {
    return <div className="text-caption text-muted-foreground">加载中…</div>;
  }

  return (
    <div className="space-y-5">
      {/* 概览卡 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard size="sm" label="总笼位" value={String(summary.totalCages)} tone="default" />
        <StatCard size="sm" label="空闲" value={String(summary.freeCages)} tone="success" />
        <StatCard size="sm" label="占用" value={String(summary.occupiedCages)} tone="info" />
        <StatCard size="sm" label="在住宠物" value={`${summary.currentCheckedIn} 只`} tone="primary" />
      </div>

      {/* 分组笼位网格 */}
      <div className="space-y-5">
        {SIZE_ORDER.map((size) => {
          const group = cages.filter((c) => c.size === size);
          if (group.length === 0) return null;
          const rates = group.map((c) => c.dailyRateCents);
          const minRate = Math.min(...rates);
          const maxRate = Math.max(...rates);
          const priceHint = minRate === maxRate
            ? `¥${centsToYuanInput(minRate)}/天`
            : `¥${centsToYuanInput(minRate)}–${centsToYuanInput(maxRate)}/天`;
          return (
            <div key={size}>
              <div className="mb-2 flex items-center gap-2">
                <span className="text-label font-medium text-muted-foreground">
                  {SIZE_LABEL[size]}笼
                </span>
                <span className="text-caption text-muted-foreground/70">
                  {group.filter((c) => c.status === "FREE").length}/{group.length} 空闲
                </span>
                <span className="text-caption text-muted-foreground/70 tabular">
                  · {priceHint}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {group.map((cage) => (
                  <CageCard
                    key={cage.id}
                    cage={cage}
                    onReload={load}
                    onEdit={() => onEditCage(cage)}
                    onCardClick={() => onCardClick(cage)}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* 空状态：无笼位 */}
      {cages.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-16">
          <div className="text-4xl" aria-hidden="true">🏠</div>
          <p className="mt-3 text-body text-muted-foreground">
            还没有笼位，去添加第一个吧
          </p>
          <Button size="md" className="mt-4" onClick={onCreateCage}>
            新增笼位
          </Button>
        </div>
      )}
    </div>
  );
}

function CageCard({
  cage,
  onReload,
  onEdit,
  onCardClick,
}: {
  cage: CageView;
  onReload: () => void;
  onEdit: () => void;
  onCardClick: () => void;
}) {
  const [, startTransition] = useTransition();
  const meta = STATUS_META[cage.status];
  const shownRateCents = cage.occupant ? cage.occupant.dailyRateCents : cage.dailyRateCents;
  const ariaLabel = [
    `笼位 ${cage.code}`,
    `${SIZE_LABEL[cage.size]}笼`,
    meta.label,
    `每日 ${centsToYuanInput(shownRateCents)} 元`,
    cage.occupant ? `宠物 ${cage.occupant.petName}，主人 ${cage.occupant.memberName}` : "",
  ]
    .filter(Boolean)
    .join("，");

  const handleStatus = (status: "FREE" | "MAINTENANCE") => {
    startTransition(async () => {
      const r = await updateCageStatus(cage.id, status);
      if (r.ok) {
        toast.success("笼位状态已更新");
        onReload();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <motion.div
      layout
      transition={springDefault}
      role="button"
      tabIndex={0}
      aria-label={ariaLabel}
      onClick={onCardClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onCardClick();
        }
      }}
      className={cn(
        "flex cursor-pointer flex-col rounded-2xl border bg-card p-3 shadow-card transition-colors",
        "hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        cage.status === "OCCUPIED"
          ? "border-info/30"
          : cage.status === "FREE"
            ? "border-border/60"
            : "border-border/60 opacity-80"
      )}
    >
      <div className="flex items-center justify-between">
        <span className="tabular text-body font-semibold">{cage.code}</span>
        <Badge className={cn("rounded-md", meta.cls)}>
          {meta.icon}
          {meta.label}
        </Badge>
      </div>

      {cage.status === "OCCUPIED" && cage.occupant ? (
        <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-info/10 px-2.5 py-2">
          <Dog className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-semibold text-foreground">
              {cage.occupant.petName}
            </div>
            <div className="mt-0.5 flex items-center gap-1 truncate text-caption text-muted-foreground">
              <UserRound className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">主人：{cage.occupant.memberName}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-caption text-info">
              <CalendarDays className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="tabular truncate">
                预计 {formatCheckOutDate(cage.occupant.expectedCheckOutAt)} 离店
              </span>
            </div>
            <div className="mt-1 tabular text-caption text-muted-foreground">
              本单 ¥{centsToYuanInput(cage.occupant.dailyRateCents)}/天
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-2.5 min-h-[54px] rounded-lg border border-dashed border-border/70 px-2.5 py-2 text-caption text-muted-foreground">
          <div className="tabular font-medium text-foreground">
            {cage.dailyRateCents > 0 ? `¥${centsToYuanInput(cage.dailyRateCents)}/天` : "未设价"}
          </div>
          <div className="mt-0.5">
            {cage.status === "FREE" ? "可入住" : "暂不可用"}
          </div>
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-1.5">
        <Button variant="text" size="sm"
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className="rounded bg-secondary px-2 py-0.5 text-caption text-muted-foreground hover:text-foreground h-auto"
        >
          编辑
        </Button>
        {cage.status !== "OCCUPIED" && (
          <Button variant="text" size="sm"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleStatus(cage.status === "MAINTENANCE" ? "FREE" : "MAINTENANCE");
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="rounded bg-secondary px-2 py-0.5 text-caption text-muted-foreground hover:text-foreground h-auto"
          >
            {cage.status === "MAINTENANCE" ? "置空闲" : "维修"}
          </Button>
        )}
      </div>
    </motion.div>
  );
}

/** 本地自然日的 MM-DD（与寄养计费的自然日口径一致） */
function formatCheckOutDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return dateKey(d).slice(5);
}

// ============ 新增 / 编辑笼位 ============

export function CageManageDialog({
  open,
  onOpenChange,
  onCreated,
  cage = null,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
  cage?: CageView | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        {open && <CageForm cage={cage} onCreated={onCreated} onOpenChange={onOpenChange} />}
      </DialogContent>
    </Dialog>
  );
}

function CageForm({
  cage,
  onCreated,
  onOpenChange,
}: {
  cage: CageView | null;
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  const [code, setCode] = useState(cage?.code ?? "");
  const [size, setSize] = useState<CageSize>(cage?.size ?? "SMALL");
  const [dailyRate, setDailyRate] = useState(
    cage && cage.dailyRateCents > 0 ? String(Number((cage.dailyRateCents / 100).toFixed(2))) : ""
  );
  const [rateTouched, setRateTouched] = useState(false);
  const [presets, setPresets] = useState<Record<CageSize, number>>({
    SMALL: 0,
    MEDIUM: 0,
    LARGE: 0,
  });
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    getSettings()
      .then((d) => {
        const next = {
          SMALL: Math.round(d.billing.boardingSmallDailyRate * 100),
          MEDIUM: Math.round(d.billing.boardingMediumDailyRate * 100),
          LARGE: Math.round(d.billing.boardingLargeDailyRate * 100),
        };
        setPresets(next);
        // 新增笼位时按规格预设价预填；编辑态保留原有挂牌价
        if (!cage && !rateTouched && next[size] > 0) {
          setDailyRate(String(Number((next[size] / 100).toFixed(2))));
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSizeChange = (nextSize: CageSize) => {
    setSize(nextSize);
    if (!cage && !rateTouched && presets[nextSize] > 0) {
      setDailyRate(String(Number((presets[nextSize] / 100).toFixed(2))));
    }
  };

  const restorePreset = () => {
    if (presets[size] > 0) {
      setDailyRate(String(Number((presets[size] / 100).toFixed(2))));
      setRateTouched(false);
    }
  };

  const handleSubmit = () => {
    if (!code.trim()) return toast.error("请输入笼位编号");
    const raw = dailyRate.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
      return toast.error("请输入大于 0 的每日价格（最多两位小数）");
    }
    const dailyRateCents = Math.round(Number(raw) * 100);
    if (dailyRateCents > 10000000) return toast.error("每日价格不能超过 100000 元");
    startTransition(async () => {
      const r = cage
        ? await updateCage({ cageId: cage.id, code: code.trim(), size, dailyRateCents })
        : await createCage({ code: code.trim(), size, dailyRateCents });
      if (r.ok) {
        toast.success(cage ? "笼位已更新" : "笼位已创建");
        onCreated();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle hint="笼位编号需唯一；规格用于看板分组，日价可单独覆盖预设价">
          {cage ? `编辑笼位 ${cage.code}` : "新增笼位"}
        </DialogTitle>
      </DialogHeader>
      <div className="space-y-4">
        <div>
          <Label>笼位编号</Label>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="如：A-03"
            className="tabular"
          />
        </div>
        <div>
          <Label>规格</Label>
          <div className="grid grid-cols-3 gap-2">
            {(["SMALL", "MEDIUM", "LARGE"] as const).map((s) => (
              <Button variant="text" size="md" bareContent pressFeedback={false}
                key={s}
                type="button"
                onClick={() => handleSizeChange(s)}
                className={
                  size === s
                    ? "rounded-xl border border-primary bg-primary-soft px-2 py-2 text-center text-body font-medium"
                    : "rounded-xl border border-border/60 bg-card px-2 py-2 text-center text-body text-muted-foreground hover:border-primary/40"
                }
              >
                {SIZE_LABEL[s]}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <Label>每日价格（元）</Label>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={dailyRate}
            onChange={(e) => {
              setDailyRate(e.target.value);
              setRateTouched(true);
            }}
            placeholder="如：58"
            className="tabular"
          />
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
            {presets[size] > 0 ? (
              <span className="tabular">
                按{SIZE_LABEL[size]}笼预设价 ¥{centsToYuanInput(presets[size])}/天预填，可单笼修改
              </span>
            ) : (
              <span>
                未设置{SIZE_LABEL[size]}笼预设价，可在{" "}
                <Link href="/settings" className="text-primary underline underline-offset-2">
                  系统设置 → 收银与提醒
                </Link>{" "}
                中配置
              </span>
            )}
            {presets[size] > 0 && (
              <Button variant="link" size="sm"
                type="button"
                onClick={restorePreset}
                className="text-primary hover:underline h-auto"
              >
                恢复预设价
              </Button>
            )}
          </div>
        </div>
        <FormActions
          onCancel={() => onOpenChange(false)}
          onSubmit={handleSubmit}
          pending={pending}
          submitLabel={cage ? "保存修改" : "创建笼位"}
          pendingLabel="保存中…"
        />
      </div>
    </>
  );
}
