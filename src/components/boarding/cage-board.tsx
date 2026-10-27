"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { Check, Plus, Dog, SprayCan, Wrench, X } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { springDefault } from "@/lib/design/motion";
import { cn } from "@/lib/utils";
import {
  listCages,
  getBoardingSummary,
  createCage,
  updateCageStatus,
} from "@/app/(app)/boarding/actions";
import type { CageView, BoardingSummary } from "@/app/(app)/boarding/actions";

const SIZE_LABEL: Record<string, string> = { LARGE: "大", MEDIUM: "中", SMALL: "小" };
const SIZE_ORDER = ["SMALL", "MEDIUM", "LARGE"] as const;

const STATUS_META: Record<
  CageView["status"],
  { label: string; cls: string; icon?: React.ReactNode }
> = {
  FREE: { label: "空闲", cls: "bg-success/10 text-success" },
  OCCUPIED: { label: "占用", cls: "bg-info/15 text-info" },
  CLEANING: { label: "清洁中", cls: "bg-warning/15 text-warning", icon: <SprayCan className="h-3 w-3" /> },
  MAINTENANCE: { label: "维修", cls: "bg-secondary text-muted-foreground", icon: <Wrench className="h-3 w-3" /> },
};

export function CageBoard({
  refreshKey = 0,
  onCreateCage,
}: {
  refreshKey?: number;
  onCreateCage: () => void;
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
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
        <StatCard label="总笼位" value={String(summary.totalCages)} tone="default" />
        <StatCard label="空闲" value={String(summary.freeCages)} tone="success" />
        <StatCard label="占用" value={String(summary.occupiedCages)} tone="info" />
        <StatCard label="清洁中" value={String(summary.cleaningCages)} tone="warning" />
        <StatCard label="在住宠物" value={`${summary.currentCheckedIn} 只`} tone="primary" />
      </div>

      {/* 分组笼位网格 */}
      <div className="space-y-5">
        {SIZE_ORDER.map((size) => {
          const group = cages.filter((c) => c.size === size);
          if (group.length === 0) return null;
          return (
            <div key={size}>
              <div className="mb-2 flex items-center gap-2">
                <span className="text-label font-medium text-muted-foreground">
                  {SIZE_LABEL[size]}笼
                </span>
                <span className="text-caption text-muted-foreground/70">
                  {group.filter((c) => c.status === "FREE").length}/{group.length} 空闲
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {group.map((cage) => (
                  <CageCard
                    key={cage.id}
                    cage={cage}
                    onReload={load}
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
          <div className="text-4xl">🏠</div>
          <p className="mt-3 text-body text-muted-foreground">
            还没有笼位，去添加第一个吧
          </p>
          <Button size="sm" className="mt-4" onClick={onCreateCage}>
            <Plus className="h-3.5 w-3.5" />
            新增笼位
          </Button>
        </div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "default" | "success" | "info" | "warning" | "primary";
}) {
  const toneCls = {
    default: "text-foreground",
    success: "text-success",
    info: "text-info",
    warning: "text-warning",
    primary: "text-primary",
  }[tone];
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className={cn("tabular mt-1 text-title font-semibold", toneCls)}>{value}</div>
    </div>
  );
}

function CageCard({
  cage,
  onReload,
}: {
  cage: CageView;
  onReload: () => void;
}) {
  const [, startTransition] = useTransition();
  const meta = STATUS_META[cage.status];

  const handleStatus = (status: "FREE" | "CLEANING" | "MAINTENANCE") => {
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
      className={cn(
        "flex flex-col rounded-2xl border bg-card p-3 shadow-card transition-colors",
        cage.status === "OCCUPIED"
          ? "border-info/30"
          : cage.status === "FREE"
            ? "border-border/60"
            : "border-warning/30 opacity-80"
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
        <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-info/10 px-2.5 py-2">
          <Dog className="h-4 w-4 shrink-0 text-info" />
          <div className="min-w-0">
            <div className="truncate text-body font-medium">{cage.occupant.petName}</div>
            <div className="truncate text-caption text-muted-foreground">
              {cage.occupant.memberName}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-2.5 min-h-[54px] rounded-lg border border-dashed border-border/70 px-2.5 py-2 text-caption text-muted-foreground">
          {cage.status === "FREE" ? "可入住" : "暂不可用"}
        </div>
      )}

      {cage.status !== "OCCUPIED" && (
        <div className="mt-2.5 flex items-center gap-1.5">
          {cage.status !== "FREE" && (
            <button
              onClick={() => handleStatus("FREE")}
              className="rounded bg-secondary px-2 py-0.5 text-caption text-muted-foreground hover:text-foreground"
            >
              置空闲
            </button>
          )}
          {cage.status !== "CLEANING" && (
            <button
              onClick={() => handleStatus("CLEANING")}
              className="rounded bg-secondary px-2 py-0.5 text-caption text-muted-foreground hover:text-foreground"
            >
              清洁
            </button>
          )}
          {cage.status !== "MAINTENANCE" && (
            <button
              onClick={() => handleStatus("MAINTENANCE")}
              className="rounded bg-secondary px-2 py-0.5 text-caption text-muted-foreground hover:text-foreground"
            >
              维修
            </button>
          )}
        </div>
      )}
    </motion.div>
  );
}

// ============ 新增笼位 ============

export function CageManageDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        {open && <CageForm onCreated={onCreated} onOpenChange={onOpenChange} />}
      </DialogContent>
    </Dialog>
  );
}

function CageForm({
  onCreated,
  onOpenChange,
}: {
  onCreated: () => void;
  onOpenChange: (v: boolean) => void;
}) {
  const [code, setCode] = useState("");
  const [size, setSize] = useState<"LARGE" | "MEDIUM" | "SMALL">("SMALL");
  const [pending, startTransition] = useTransition();

  const handleSubmit = () => {
    if (!code.trim()) return toast.error("请输入笼位编号");
    startTransition(async () => {
      const r = await createCage({ code: code.trim(), size });
      if (r.ok) {
        toast.success("笼位已创建");
        onCreated();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>新增笼位</DialogTitle>
        <DialogDescription>编号需唯一，规格影响可选宠物体型</DialogDescription>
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
              <button
                key={s}
                type="button"
                onClick={() => setSize(s)}
                className={
                  size === s
                    ? "rounded-xl border border-primary bg-primary-soft px-2 py-2 text-center text-body font-medium"
                    : "rounded-xl border border-border/60 bg-card px-2 py-2 text-center text-body text-muted-foreground hover:border-primary/40"
                }
              >
                {SIZE_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            <Check className="h-4 w-4" />
            {pending ? "创建中…" : "创建笼位"}
          </Button>
        </div>
      </div>
    </>
  );
}
