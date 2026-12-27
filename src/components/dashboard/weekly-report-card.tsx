"use client";

// P1-F：经营报告（随所选自然周期：月报/季报/年报/自定义）折叠卡片
import { useState } from "react";
import { FileBarChart, ChevronDown, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getExportGoodsSummary } from "@/app/(app)/dashboard/actions";
import type {
  DashboardData,
  DashboardRangeInput,
  DashboardRangePreset,
} from "@/app/(app)/dashboard/actions";
import { goodsToCsv, downloadCsv } from "@/lib/export-csv";
import { formatYuan } from "@/lib/format";

const REPORT_NAMES: Record<DashboardRangePreset, string> = {
  today: "经营日报",
  yesterday: "经营日报",
  thisWeek: "经营周报",
  lastWeek: "经营周报",
  thisMonth: "经营月报",
  lastMonth: "经营月报",
  thisQuarter: "经营季报",
  thisYear: "经营年报",
  month: "经营月报",
  custom: "经营报告",
};

export function WeeklyReportCard({
  data,
  range,
}: {
  data: DashboardData;
  range: DashboardRangeInput;
}) {
  const [open, setOpen] = useState(false);
  const { profit, overview, range: resolved } = data;

  const exportGoods = async () => {
    toast.loading("正在导出…", { id: "export-goods" });
    try {
      const rows = await getExportGoodsSummary(range);
      downloadCsv(
        `商品销售汇总_${resolved.startLabel}_${resolved.endLabel}.csv`,
        goodsToCsv(rows)
      );
      toast.success(`已导出 ${rows.length} 个商品`, { id: "export-goods" });
    } catch {
      toast.error("导出失败", { id: "export-goods" });
    }
  };

  return (
    <div className="rounded-[20px] border border-border/60 bg-card shadow-card">
      <Button variant="text" size="md" bareContent pressFeedback={false}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
            <FileBarChart className="h-4 w-4" />
          </span>
          <div>
            <div className="text-title font-semibold">
              {REPORT_NAMES[resolved.preset]}（{resolved.label}）
            </div>
            <div className="text-caption text-muted-foreground">
              {resolved.startLabel} ~ {resolved.endLabel} · 共 {resolved.days} 天
            </div>
          </div>
        </div>
        <ChevronDown
          className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </Button>

      <Collapse open={open}>
        <div className="space-y-4 border-t border-border/60 px-5 py-4">
          {/* 核心指标 */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Metric label="营业额" value={`¥${formatYuan(profit.revenue)}`} />
            <Metric label="订单数" value={`${data.orderCount} 单`} />
            <Metric label="客单价" value={`¥${formatYuan(profit.avgOrderValue)}`} />
            <Metric
              label="利润"
              value={`¥${formatYuan(profit.profit)}`}
              tone={profit.profit >= 0 ? "success" : "danger"}
            />
            <Metric label="新增会员" value={`${data.newMembers} 人`} />
            <Metric label="储值总额" value={`¥${formatYuan(data.storageTotal)}`} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-caption text-muted-foreground">
              收入构成：
              {data.revenueMix.map((m) => `${m.label} ¥${formatYuan(m.value)}`).join(" · ") || "—"}
              {profit.costEstimated ? "（成本含估算*）" : ""}
            </div>
            <Button variant="outline" size="md" onClick={() => void exportGoods()}>
              <Download className="h-3.5 w-3.5" />
              导出商品销售汇总
            </Button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <SubList
              title="服务销量 Top5"
              rows={data.serviceRanking.map((s) => ({ text: s.name, value: `${s.quantity} 次` }))}
            />
            <SubList
              title="商品销量 Top5"
              rows={data.productRanking.map((p) => ({ text: p.name, value: `${p.quantity} 件` }))}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Metric
              label="库存预警"
              value={`${overview.stockWarning} 件`}
              small
              tone={overview.stockWarning > 0 ? "warning" : "default"}
            />
            <Metric
              label="临期/过期"
              value={`${overview.expiryWarning} 件`}
              small
              tone={overview.expiryWarning > 0 ? "warning" : "default"}
            />
            <Metric label="提成合计" value={`¥${formatYuan(data.commissionTotal)}`} small />
          </div>
        </div>
      </Collapse>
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
        <div className="text-caption text-muted-foreground">
          {title.includes("服务")
            ? "本区间没有服务成交"
            : "本区间没有商品成交"}
        </div>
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
