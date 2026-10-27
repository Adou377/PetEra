"use client";

// P1-F：经营周报（近 7 天）折叠卡片
import { useEffect, useState } from "react";
import { FileBarChart, ChevronDown, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getWeeklyReport, getExportGoodsSummary } from "@/app/(app)/dashboard/actions";
import type { WeeklyReport } from "@/app/(app)/dashboard/actions";
import { goodsToCsv, downloadCsv, nowStamp } from "@/lib/export-csv";

function fmt(n: number): string {
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function WeeklyReportCard() {
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void getWeeklyReport().then(setReport).catch(() => setReport(null));
  }, []);

  const exportGoods = async () => {
    toast.loading("正在导出…", { id: "export-goods" });
    try {
      const rows = await getExportGoodsSummary(7);
      downloadCsv(`商品销售汇总_${nowStamp()}.csv`, goodsToCsv(rows));
      toast.success(`已导出 ${rows.length} 个商品`, { id: "export-goods" });
    } catch {
      toast.error("导出失败", { id: "export-goods" });
    }
  };

  return (
    <div className="rounded-[20px] border border-border/60 bg-card shadow-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
            <FileBarChart className="h-4 w-4" />
          </span>
          <div>
            <div className="text-title font-semibold">经营周报（近 7 天）</div>
            <div className="text-caption text-muted-foreground">
              {report ? `${report.startLabel} ~ ${report.endLabel}` : "加载中…"}
            </div>
          </div>
        </div>
        <ChevronDown
          className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>

      {open && report && (
        <div className="space-y-4 border-t border-border/60 px-5 py-4">
          {/* 核心指标 */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Metric label="实收" value={`¥${fmt(report.revenue)}`} />
            <Metric label="订单数" value={`${report.orderCount} 单`} />
            <Metric label="客单价" value={`¥${fmt(report.avgOrderValue)}`} />
            <Metric label="利润" value={`¥${fmt(report.profit)}`} tone={report.profit >= 0 ? "success" : "danger"} />
            <Metric label="新增会员" value={`${report.newMembers} 人`} />
            <Metric label="储值总额" value={`¥${fmt(report.storageTotal)}`} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-caption text-muted-foreground">
              收入构成：
              {report.mix.map((m) => `${m.label} ¥${fmt(m.value)}`).join(" · ") || "—"}
              {report.costEstimated ? "（成本含估算*）" : ""}
            </div>
            <Button variant="outline" size="sm" onClick={() => void exportGoods()}>
              <Download className="h-3.5 w-3.5" />
              导出商品销售汇总
            </Button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <SubList title="服务销量 Top5" rows={report.topServices.map((s) => ({ text: s.name, value: `${s.quantity} 次` }))} />
            <SubList title="商品销量 Top5" rows={report.topProducts.map((p) => ({ text: p.name, value: `${p.quantity} 件` }))} />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="积分兑换" value={`${report.pointsRedemptions} 单`} small />
            <Metric label="库存预警" value={`${report.stockWarningCount} 件`} small tone={report.stockWarningCount > 0 ? "warning" : "default"} />
            <Metric label="临期/过期" value={`${report.expiryWarningCount} 件`} small tone={report.expiryWarningCount > 0 ? "warning" : "default"} />
            <Metric label="提成合计" value={`¥${fmt(report.commissionTotal)}`} small />
          </div>
        </div>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  tone = "default",
  small,
}: {
  label: string;
  value: string;
  tone?: "default" | "success" | "warning" | "danger";
  small?: boolean;
}) {
  const toneCls =
    tone === "success"
      ? "text-success"
      : tone === "warning"
        ? "text-warning"
        : tone === "danger"
          ? "text-destructive"
          : "text-foreground";
  return (
    <div className="rounded-xl bg-muted/40 px-3 py-2.5">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className={cn("tabular mt-0.5 font-semibold", small ? "text-body" : "text-title", toneCls)}>
        {value}
      </div>
    </div>
  );
}

function SubList({ title, rows }: { title: string; rows: { text: string; value: string }[] }) {
  return (
    <div className="rounded-xl bg-muted/40 px-3 py-2.5">
      <div className="mb-2 text-caption text-muted-foreground">{title}</div>
      {rows.length === 0 ? (
        <div className="text-caption text-muted-foreground">暂无数据</div>
      ) : (
        <div className="space-y-1.5">
          {rows.map((r, i) => (
            <div key={r.text} className="flex items-center justify-between gap-2 text-body">
              <span className="truncate">
                <span className="tabular mr-1.5 text-caption text-muted-foreground">{i + 1}.</span>
                {r.text}
              </span>
              <span className="tabular shrink-0 font-medium">{r.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}