"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  ArrowLeft,
  Clock,
  PlayCircle,
  StopCircle,
  Printer,
  History,
  RefreshCw,
  Wallet,
  Smartphone,
  CreditCard,
  Coins,
  BadgeAlert,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  currentShift,
  openShift,
  closeShift,
  listShifts,
  getShift,
} from "@/app/(app)/shifts/actions";
import type { ShiftSummary, ShiftDetail } from "@/app/(app)/shifts/actions";
import { cn } from "@/lib/utils";

const yuan = (n: number) => `¥${n.toFixed(2)}`;

function fmtTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function durationText(openedAt: string, closedAt: string | null): string {
  const end = closedAt ? new Date(closedAt).getTime() : Date.now();
  const mins = Math.max(0, Math.round((end - new Date(openedAt).getTime()) / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`;
}

export function ShiftDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [shift, setShift] = useState<ShiftSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [, startTransition] = useTransition();

  const refresh = useCallback(async () => {
    try {
      setShift(await currentShift());
    } catch {
      // 未登录等场景静默
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    startTransition(async () => {
      setLoading(true);
      await refresh();
    });
  }, [open, refresh]);

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        // 关闭时通知顶栏刷新开班状态
        if (!v) window.dispatchEvent(new Event("shift:changed"));
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            交班 / 日结
          </DialogTitle>
          <DialogDescription>
            开班后收银结算自动计入本班；交班时汇总各支付方式销售额并核对现金。
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="current">
          <TabsList stretch="responsive">
            <TabsTrigger value="current">
              <Clock className="h-3.5 w-3.5" />
              当前班次
            </TabsTrigger>
            <TabsTrigger value="history">
              <History className="h-3.5 w-3.5" />
              班次记录
            </TabsTrigger>
          </TabsList>

          <TabsContent value="current" className="mt-4">
            {loading ? (
              <div className="py-10 text-center text-caption text-muted-foreground">
                加载中…
              </div>
            ) : shift ? (
              <OpenShiftPanel
                shift={shift}
                onRefresh={refresh}
                onClosed={(s) => {
                  setShift(null);
                  printReport(s);
                }}
              />
            ) : (
              <OpenShiftForm onOpened={refresh} />
            )}
          </TabsContent>

          <TabsContent value="history" className="mt-4">
            <ShiftHistory />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

// ============ 开班 ============

function OpenShiftForm({ onOpened }: { onOpened: () => Promise<void> }) {
  const [floatText, setFloatText] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async () => {
    const openingFloatYuan = floatText.trim() === "" ? 0 : parseFloat(floatText);
    if (Number.isNaN(openingFloatYuan) || openingFloatYuan < 0) {
      toast.error("请输入正确的备用金金额");
      return;
    }
    setPending(true);
    const r = await openShift({ openingFloatYuan });
    setPending(false);
    if (r.ok) {
      toast.success(`已开班 ${r.data.shiftNo}`);
      window.dispatchEvent(new Event("shift:changed"));
      await onOpened();
    } else {
      toast.error(r.error);
    }
  };

  return (
    <div className="space-y-4 py-2">
      <div className="flex items-start gap-3 rounded-xl bg-primary-soft/60 p-4">
        <PlayCircle className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="text-body">
          当前没有进行中的班次。开班后，本班期间的收银结算会自动归集到班次，交班时统一汇总。
        </div>
      </div>
      <div>
        <label className="text-caption text-muted-foreground">
          期初备用金（抽屉起始现金，可留空为 0）
        </label>
        <div className="mt-1.5 flex items-center gap-2">
          <input
            type="text"
            inputMode="decimal"
            value={floatText}
            onChange={(e) => setFloatText(e.target.value.replace(/[^\d.]/g, ""))}
            placeholder="0.00"
            className="tabular h-10 w-40 rounded-lg border border-border/70 bg-card px-3 text-right text-body outline-none focus:border-primary/50"
          />
          <Button onClick={submit} disabled={pending}>
            <PlayCircle className="h-4 w-4" />
            {pending ? "开班中…" : "开班"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ============ 进行中的班次 ============

function BreakdownRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-secondary/50 px-3 py-2">
      <span className="flex items-center gap-2 text-body text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="tabular text-body font-medium">{yuan(value)}</span>
    </div>
  );
}

function OpenShiftPanel({
  shift,
  onRefresh,
  onClosed,
}: {
  shift: ShiftSummary;
  onRefresh: () => Promise<void>;
  onClosed: (report: ShiftSummary) => void;
}) {
  const [closingText, setClosingText] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const doRefresh = async () => {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  };

  const submit = async () => {
    const hasCount = closingText.trim() !== "";
    const closingFloatYuan = hasCount ? parseFloat(closingText) : null;
    if (hasCount && (Number.isNaN(closingFloatYuan) || closingFloatYuan! < 0)) {
      toast.error("请输入正确的期末现金金额");
      return;
    }
    if (!window.confirm(`确认交班 ${shift.shiftNo}？交班后该班次不可再录入订单。`))
      return;
    setPending(true);
    const r = await closeShift({
      shiftId: shift.id,
      closingFloatYuan,
      note: note.trim() || null,
    });
    setPending(false);
    if (r.ok) {
      toast.success(`已交班 ${r.data.shiftNo}`);
      window.dispatchEvent(new Event("shift:changed"));
      onClosed(r.data);
    } else {
      toast.error(r.error);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl border border-border/60 bg-card px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-body font-semibold text-info">{shift.shiftNo}</span>
            <span className="rounded-md bg-success/15 px-1.5 py-0.5 text-[11px] font-medium text-success">
              进行中
            </span>
          </div>
          <div className="mt-0.5 text-caption text-muted-foreground">
            {shift.staffName} · 开班 {fmtTime(shift.openedAt)} · 已持续{" "}
            {durationText(shift.openedAt, null)}
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={doRefresh} disabled={refreshing}>
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          刷新
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <BreakdownRow
          icon={<Smartphone className="h-3.5 w-3.5" />}
          label="微信"
          value={shift.wechatSalesYuan}
        />
        <BreakdownRow
          icon={<CreditCard className="h-3.5 w-3.5" />}
          label="支付宝"
          value={shift.alipaySalesYuan}
        />
        <BreakdownRow
          icon={<Wallet className="h-3.5 w-3.5" />}
          label="现金销售"
          value={shift.cashSalesYuan}
        />
        <BreakdownRow
          icon={<Coins className="h-3.5 w-3.5" />}
          label="余额抵扣"
          value={shift.balanceSalesYuan}
        />
      </div>

      <div className="space-y-1.5 rounded-xl bg-secondary/40 p-3 text-caption">
        <div className="flex justify-between">
          <span className="text-muted-foreground">订单数</span>
          <span className="tabular font-medium">
            {shift.orderCount} 笔 · 挂单 {shift.holdCount}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">退款金额</span>
          <span className="tabular font-medium text-destructive">
            -{yuan(shift.refundAmountYuan)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">期初备用金</span>
          <span className="tabular font-medium">{yuan(shift.openingFloatYuan)}</span>
        </div>
        <div className="flex justify-between border-t border-border/60 pt-1.5 text-body">
          <span className="font-medium">应交现金</span>
          <span className="tabular font-semibold text-primary">
            {yuan(shift.cashInDrawerYuan)}
          </span>
        </div>
        <p className="pt-1 text-[11px] text-muted-foreground">
          应交现金 = 期初备用金 + 现金收款 - 退款（退款默认从现金抽屉出）
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-caption text-muted-foreground">
            期末实点现金（可选）
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={closingText}
            onChange={(e) => setClosingText(e.target.value.replace(/[^\d.]/g, ""))}
            placeholder="清点后填写"
            className="tabular mt-1 h-9 w-full rounded-lg border border-border/70 bg-card px-3 text-right text-body outline-none focus:border-primary/50"
          />
        </div>
        <div>
          <label className="text-caption text-muted-foreground">备注（可选）</label>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="如：长款 5 元"
            className="mt-1 bg-card"
          />
        </div>
      </div>

      <Button className="w-full" onClick={submit} disabled={pending}>
        <StopCircle className="h-4 w-4" />
        {pending ? "交班中…" : "交班并生成日结单"}
      </Button>
    </div>
  );
}

// ============ 历史班次 ============

function ShiftHistory() {
  const [list, setList] = useState<ShiftSummary[] | null>(null);
  const [detail, setDetail] = useState<ShiftDetail | null>(null);

  useEffect(() => {
    listShifts({ status: "CLOSED", limit: 50 })
      .then((r) => setList(r.shifts))
      .catch(() => setList([]));
  }, []);

  if (list === null) {
    return (
      <div className="py-10 text-center text-caption text-muted-foreground">
        加载中…
      </div>
    );
  }
  if (list.length === 0) {
    return (
      <div className="py-10 text-center text-caption text-muted-foreground">
        暂无已交班记录
      </div>
    );
  }

  if (detail) {
    return <ShiftDetailView detail={detail} onBack={() => setDetail(null)} />;
  }

  return (
    <div className="max-h-[460px] space-y-1.5 overflow-y-auto">
      {list.map((s) => {
        const variance = s.cashVarianceYuan;
        return (
          <button
            key={s.id}
            onClick={() => getShift(s.id).then(setDetail).catch((e) => toast.error(e.message))}
            className="flex w-full items-center justify-between rounded-lg border border-border/60 bg-card px-3 py-2.5 text-left hover:border-primary/40"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-body font-medium text-info">{s.shiftNo}</span>
                <span className="text-caption text-muted-foreground">{s.staffName}</span>
              </div>
              <div className="truncate text-caption text-muted-foreground">
                {fmtTime(s.openedAt)} - {s.closedAt ? fmtTime(s.closedAt).slice(11) : ""} ·{" "}
                {s.orderCount} 笔
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {variance != null && variance !== 0 && (
                <span
                  className={cn(
                    "flex items-center gap-1 text-[11px]",
                    variance > 0 ? "text-success" : "text-destructive"
                  )}
                >
                  <BadgeAlert className="h-3 w-3" />
                  {variance > 0 ? "长" : "短"} {yuan(Math.abs(variance))}
                </span>
              )}
              <span className="tabular text-body font-semibold">
                {yuan(
                  s.cashSalesYuan +
                    s.wechatSalesYuan +
                    s.alipaySalesYuan +
                    s.balanceSalesYuan
                )}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function ShiftDetailView({
  detail,
  onBack,
}: {
  detail: ShiftDetail;
  onBack: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          返回列表
        </Button>
        <Button variant="outline" size="sm" onClick={() => printReport(detail)}>
          <Printer className="h-3.5 w-3.5" />
          打印
        </Button>
      </div>
      <ReportSummary shift={detail} />
      <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-border/60">
        {detail.orders.length === 0 ? (
          <div className="py-6 text-center text-caption text-muted-foreground">
            本班无订单
          </div>
        ) : (
          detail.orders.map((o) => (
            <div
              key={o.id}
              className="flex items-center justify-between border-b border-border/40 px-3 py-1.5 text-caption last:border-0"
            >
              <div>
                <span className="tabular text-info">{o.orderNo}</span>
                <span className="ml-2 text-muted-foreground">
                  {o.memberName ?? "散客"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {o.refundedAmountYuan > 0 && (
                  <span className="text-destructive">退 {yuan(o.refundedAmountYuan)}</span>
                )}
                <span className="tabular">{yuan(o.actualAmountYuan)}</span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============ 日结单汇总与打印 ============

export function ReportSummary({ shift }: { shift: ShiftSummary }) {
  const total =
    shift.cashSalesYuan +
    shift.wechatSalesYuan +
    shift.alipaySalesYuan +
    shift.balanceSalesYuan;
  const variance = shift.cashVarianceYuan;
  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-card p-4">
      <div className="flex items-center justify-between">
        <span className="text-body font-semibold">{shift.shiftNo} 日结单</span>
        <span className="text-caption text-muted-foreground">{shift.staffName}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-caption">
        <span className="text-muted-foreground">开班时间</span>
        <span className="text-right tabular">{fmtTime(shift.openedAt)}</span>
        <span className="text-muted-foreground">交班时间</span>
        <span className="text-right tabular">
          {shift.closedAt ? fmtTime(shift.closedAt) : "-"}
        </span>
        <span className="text-muted-foreground">当班时长</span>
        <span className="text-right tabular">
          {durationText(shift.openedAt, shift.closedAt)}
        </span>
      </div>
      <div className="my-1 border-t border-border/60" />
      <div className="space-y-1 text-caption">
        <Line label="微信收款" value={shift.wechatSalesYuan} />
        <Line label="支付宝收款" value={shift.alipaySalesYuan} />
        <Line label="现金收款" value={shift.cashSalesYuan} />
        <Line label="余额抵扣" value={shift.balanceSalesYuan} />
        <Line label="退款金额" value={-shift.refundAmountYuan} danger />
        <div className="flex justify-between border-t border-border/60 pt-1 text-body font-semibold">
          <span>销售净额</span>
          <span className="tabular">{yuan(total - shift.refundAmountYuan)}</span>
        </div>
      </div>
      <div className="my-1 border-t border-border/60" />
      <div className="space-y-1 text-caption">
        <Line label="期初备用金" value={shift.openingFloatYuan} />
        <Line label="应交现金" value={shift.cashInDrawerYuan} />
        <Line
          label="期末实点现金"
          value={shift.closingFloatYuan ?? 0}
          muted={shift.closingFloatYuan == null}
          empty={shift.closingFloatYuan == null}
        />
        {variance != null && (
          <div
            className={cn(
              "flex justify-between font-medium",
              variance === 0
                ? "text-muted-foreground"
                : variance > 0
                  ? "text-success"
                  : "text-destructive"
            )}
          >
            <span>现金盈亏</span>
            <span className="tabular">
              {variance === 0 ? "账实相符" : `${variance > 0 ? "长款" : "短款"} ${yuan(Math.abs(variance))}`}
            </span>
          </div>
        )}
      </div>
      {shift.note && (
        <p className="border-t border-border/60 pt-1 text-caption text-muted-foreground">
          备注：{shift.note}
        </p>
      )}
    </div>
  );
}

function Line({
  label,
  value,
  danger,
  muted,
  empty,
}: {
  label: string;
  value: number;
  danger?: boolean;
  muted?: boolean;
  empty?: boolean;
}) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span
        className={cn(
          "tabular",
          danger && "text-destructive",
          muted && "text-muted-foreground"
        )}
      >
        {empty ? "未清点" : yuan(value)}
      </span>
    </div>
  );
}

// 调起系统打印：新开窗口写入日结单 HTML（Electron 桌面端可用）
export function printReport(shift: ShiftSummary) {
  const total =
    shift.cashSalesYuan +
    shift.wechatSalesYuan +
    shift.alipaySalesYuan +
    shift.balanceSalesYuan;
  const row = (label: string, value: string) =>
    `<tr><td style="padding:2px 8px;color:#555">${label}</td><td style="padding:2px 8px;text-align:right">${value}</td></tr>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>日结单 ${shift.shiftNo}</title>
  <style>body{font-family:-apple-system,'Microsoft YaHei',sans-serif;padding:24px;color:#111}h2{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:8px;font-size:14px}.total{font-weight:700;border-top:1px solid #999}</style>
  </head><body>
  <h2>交班日结单 ${shift.shiftNo}</h2>
  <div style="color:#666;font-size:13px">${shift.staffName} · ${fmtTime(shift.openedAt)} 至 ${
    shift.closedAt ? fmtTime(shift.closedAt) : ""
  } · ${durationText(shift.openedAt, shift.closedAt)}</div>
  <table>
    ${row("微信收款", yuan(shift.wechatSalesYuan))}
    ${row("支付宝收款", yuan(shift.alipaySalesYuan))}
    ${row("现金收款", yuan(shift.cashSalesYuan))}
    ${row("余额抵扣", yuan(shift.balanceSalesYuan))}
    ${row("退款金额", "-" + yuan(shift.refundAmountYuan))}
    <tr class="total"><td style="padding:6px 8px">销售净额</td><td style="padding:6px 8px;text-align:right;font-weight:700">${yuan(
      total - shift.refundAmountYuan
    )}</td></tr>
    ${row("期初备用金", yuan(shift.openingFloatYuan))}
    ${row("应交现金", yuan(shift.cashInDrawerYuan))}
    ${row(
      "期末实点现金",
      shift.closingFloatYuan != null ? yuan(shift.closingFloatYuan) : "未清点"
    )}
    ${
      shift.cashVarianceYuan != null
        ? row(
            "现金盈亏",
            shift.cashVarianceYuan === 0
              ? "账实相符"
              : `${shift.cashVarianceYuan > 0 ? "长款" : "短款"} ${yuan(
                  Math.abs(shift.cashVarianceYuan)
                )}`
          )
        : ""
    }
    ${row("订单数", `${shift.orderCount} 笔`)}
    ${row("挂单数", `${shift.holdCount} 笔`)}
  </table>
  ${shift.note ? `<p style="color:#666;font-size:13px">备注：${shift.note}</p>` : ""}
  <script>window.onload=function(){window.print()}</script>
  </body></html>`;
  const win = window.open("", "_blank", "width=420,height=640");
  if (!win) {
    toast.error("浏览器阻止了打印窗口，请允许弹窗后重试");
    return;
  }
  win.document.write(html);
  win.document.close();
}
