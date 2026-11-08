"use client";

// P1-D：营销中心——券模板管理 + 发券 + 券列表
import { useCallback, useEffect, useState, useTransition } from "react";
import { Check, Copy, Plus, Ticket, Power, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
  ListPageHeader,
  ListPageShell,
  ListPageToolbar,
} from "@/components/layout/list-page";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  listCouponTemplates,
  createCouponTemplate,
  toggleCouponTemplate,
  issueCoupon,
  listCoupons,
} from "@/app/(app)/marketing/actions";
import { listMembers } from "@/app/(app)/members/actions";
import type {
  CouponTemplateView,
  CouponView,
} from "@/app/(app)/marketing/actions";

const COUPON_STATUS: Record<string, { text: string; cls: string }> = {
  AVAILABLE: { text: "可用", cls: "bg-success/10 text-success" },
  USED: { text: "已用", cls: "bg-secondary text-muted-foreground" },
  EXPIRED: { text: "已过期", cls: "bg-muted text-muted-foreground" },
  CANCELLED: { text: "已作废", cls: "bg-destructive/10 text-destructive" },
};

function fmtMoney(n: number): string {
  return n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function MarketingPage() {
  const [tab, setTab] = useState<"templates" | "coupons">("templates");
  const [templates, setTemplates] = useState<CouponTemplateView[] | null>(null);
  const [coupons, setCoupons] = useState<{ coupons: CouponView[]; total: number } | null>(null);
  const [couponFilter, setCouponFilter] = useState("ALL");
  const [couponPage, setCouponPage] = useState(1);
  const [couponPageSize, setCouponPageSize] = usePageSize();
  const [, startTransition] = useTransition();

  const loadTemplates = useCallback(() => {
    startTransition(async () => {
      setTemplates(await listCouponTemplates());
    });
  }, []);

  const loadCoupons = useCallback(() => {
    startTransition(async () => {
      setCoupons(
        await listCoupons({
          status: couponFilter,
          skip: (couponPage - 1) * couponPageSize,
          take: couponPageSize,
        })
      );
    });
  }, [couponFilter, couponPage, couponPageSize]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    loadCoupons();
  }, [loadCoupons]);

  return (
    <ListPageShell>
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as typeof tab)}
        className="flex min-h-0 flex-1 flex-col gap-4"
      >
        <ListPageHeader>
          <ListPageToolbar>
            <TabsList>
              <TabsTrigger value="templates">券模板</TabsTrigger>
              <TabsTrigger value="coupons">券列表</TabsTrigger>
            </TabsList>
            {tab === "templates" && <NewTemplateDialog onCreated={loadTemplates} />}
          </ListPageToolbar>

          {tab === "coupons" && (
            <Tabs
              value={couponFilter}
              onValueChange={(v) => {
                setCouponFilter(v);
                setCouponPage(1);
              }}
            >
              <TabsList>
                {(
                  [
                    ["ALL", "全部"],
                    ["AVAILABLE", "可用"],
                    ["USED", "已用"],
                    ["EXPIRED", "已过期"],
                  ] as const
                ).map(([k, label]) => (
                  <TabsTrigger key={k} value={k}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
        </ListPageHeader>

        <TabsContent value="templates" className="flex min-h-0 flex-1 flex-col">
          {templates === null ? (
            <DataTableShell>
              <DataTableBody>
                <DataTableState>加载中…</DataTableState>
              </DataTableBody>
            </DataTableShell>
          ) : templates.length === 0 ? (
            <DataTableShell>
              <DataTableBody>
                <DataTableState>还没有券模板，点击右上角创建</DataTableState>
              </DataTableBody>
            </DataTableShell>
          ) : (
            <DataTableShell className="border-0 bg-transparent">
              <DataTableBody className="pb-1">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {templates.map((t) => (
                    <div key={t.id} className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <Ticket className="h-4 w-4 text-primary" />
                            <span className="text-body font-semibold">{t.name}</span>
                          </div>
                          <div className="mt-1 text-caption text-muted-foreground">
                            {t.type === "FIXED_AMOUNT" ? "满减" : "折扣"}
                            {t.type === "FIXED_AMOUNT"
                              ? ` ¥${fmtMoney(t.value)}`
                              : ` ${t.value}%`}
                            {t.threshold > 0 ? `（满 ${fmtMoney(t.threshold)} 可用）` : "（无门槛）"}
                          </div>
                        </div>
                        <Badge
                          className={cn(
                            "rounded-md",
                            t.status === "ON_SALE" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"
                          )}
                        >
                          {t.status === "ON_SALE" ? "启用" : "停用"}
                        </Badge>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-muted/40 px-3 py-2 text-caption">
                        <span className="text-muted-foreground">已发 {t.issuedCount} / {t.totalCount === -1 ? "不限" : t.totalCount}</span>
                        <span className="text-muted-foreground">每人限领 {t.perMemberLimit}</span>
                        <span className="col-span-2 text-muted-foreground">
                          {new Date(t.startAt).toLocaleDateString("zh-CN")} ~ {new Date(t.endAt).toLocaleDateString("zh-CN")}
                        </span>
                      </div>

                      <div className="mt-3 flex items-center justify-end gap-2">
                        <IssueDialog template={t} onDone={loadTemplates} />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={async () => {
                            const r = await toggleCouponTemplate(t.id, t.status === "ON_SALE" ? "OFF_SALE" : "ON_SALE");
                            if (r.ok) {
                              toast.success(t.status === "ON_SALE" ? "已停用" : "已启用");
                              void loadTemplates();
                            } else {
                              toast.error(r.error);
                            }
                          }}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {t.status === "ON_SALE" ? "停用" : "启用"}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </DataTableBody>
            </DataTableShell>
          )}
        </TabsContent>

        <TabsContent value="coupons" className="flex min-h-0 flex-1 flex-col">
          <DataTableShell>
            <DataTableBody>
              {coupons === null ? (
                <DataTableState>加载中…</DataTableState>
              ) : coupons.coupons.length === 0 ? (
                <DataTableState>暂无券记录</DataTableState>
              ) : (
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-border/60">
                      <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">券码</th>
                      <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">模板</th>
                      <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">优惠</th>
                      <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">归属会员</th>
                      <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">状态</th>
                      <th className="px-4 py-2.5 text-label font-medium text-muted-foreground">有效期至</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coupons.coupons.map((c) => {
                      const st = COUPON_STATUS[c.status];
                      return (
                        <tr key={c.id} className="border-b border-border/40 last:border-0 hover:bg-secondary/40">
                          <td className="tabular px-4 py-2.5 font-mono text-sm font-semibold">{c.code}</td>
                          <td className="px-4 py-2.5">{c.templateName}</td>
                          <td className="tabular px-4 py-2.5 text-caption">
                            {c.type === "FIXED_AMOUNT" ? `减 ¥${fmtMoney(c.value)}` : `${c.value}% 折`}
                            {c.threshold > 0 ? ` / 满${fmtMoney(c.threshold)}` : ""}
                          </td>
                          <td className="px-4 py-2.5 text-caption">
                            {c.memberName ?? <span className="text-muted-foreground">未绑定</span>}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge className={cn("rounded-md", st.cls)}>{st.text}</Badge>
                          </td>
                          <td className="tabular px-4 py-2.5 text-caption text-muted-foreground">
                            {new Date(c.expiresAt).toLocaleDateString("zh-CN")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </DataTableBody>

            <DataTableFooter>
              <Pagination
                page={couponPage}
                pageSize={couponPageSize}
                total={coupons?.total ?? 0}
                unit="张"
                onPageChange={setCouponPage}
                onPageSizeChange={setCouponPageSize}
              />
            </DataTableFooter>
          </DataTableShell>
        </TabsContent>
      </Tabs>
    </ListPageShell>
  );
}

// ============ 新建模板 ============

function NewTemplateDialog({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<"FIXED_AMOUNT" | "DISCOUNT">("FIXED_AMOUNT");
  const [threshold, setThreshold] = useState("0");
  const [value, setValue] = useState("");
  const [totalCount, setTotalCount] = useState("-1");
  const [perMemberLimit, setPerMemberLimit] = useState("1");
  const [startAt, setStartAt] = useState("");
  const [endAt, setEndAt] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return toast.error("请填写模板名称");
    const val = Number(value);
    if (!(val > 0)) return toast.error("请填写优惠值");
    if (!startAt || !endAt) return toast.error("请选择活动起止时间");

    setPending(true);
    const r = await createCouponTemplate({
      name: name.trim(),
      type,
      threshold: Number(threshold) || 0,
      value: val,
      totalCount: Number(totalCount) || -1,
      perMemberLimit: Math.max(1, Number(perMemberLimit) || 1),
      startAt: new Date(startAt).toISOString(),
      endAt: new Date(endAt).toISOString(),
    });
    setPending(false);
    if (r.ok) {
      toast.success("模板已创建");
      setOpen(false);
      setName("");
      setValue("");
      onCreated();
    } else {
      toast.error(r.error);
    }
  };

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5" />
        新建模板
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>新建券模板</DialogTitle>
            <DialogDescription>满减券按固定金额减价；折扣券按百分比折扣（1-99）</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            <div>
              <Label>模板名称</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如 满100减20" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>类型</Label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as "FIXED_AMOUNT" | "DISCOUNT")}
                  className="mt-1 h-9 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus:border-primary"
                >
                  <option value="FIXED_AMOUNT">满减（减 Y 元）</option>
                  <option value="DISCOUNT">折扣（Y%）</option>
                </select>
              </div>
              <div>
                <Label>{type === "FIXED_AMOUNT" ? "减额（元）" : "折扣百分比"}</Label>
                <Input
                  type="number"
                  min={0}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder={type === "FIXED_AMOUNT" ? "如 20" : "如 9（即 9%）"}
                />
              </div>
              <div>
                <Label>满 X 元可用（0=无门槛）</Label>
                <Input type="number" min={0} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              </div>
              <div>
                <Label>发行量（-1=不限）</Label>
                <Input type="number" value={totalCount} onChange={(e) => setTotalCount(e.target.value)} />
              </div>
              <div>
                <Label>每人限领</Label>
                <Input type="number" min={1} value={perMemberLimit} onChange={(e) => setPerMemberLimit(e.target.value)} />
              </div>
              <div>
                <Label>开始时间</Label>
                <Input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
              </div>
              <div>
                <Label>结束时间</Label>
                <Input type="datetime-local" value={endAt} onChange={(e) => setEndAt(e.target.value)} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                <X className="h-4 w-4" />
                取消
              </Button>
              <Button type="submit" disabled={pending}>
                <Check className="h-4 w-4" />
                {pending ? "创建中…" : "创建"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ============ 发券 ============

function IssueDialog({ template, onDone }: { template: CouponTemplateView; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState("1");
  const [bindMode, setBindMode] = useState<"none" | "member">("none");
  const [memberQuery, setMemberQuery] = useState("");
  const [memberId, setMemberId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [resultCodes, setResultCodes] = useState<string[] | null>(null);

  const submit = async () => {
    const n = parseInt(count);
    if (Number.isNaN(n) || n < 1) return toast.error("请输入正确的发券数量");
    setPending(true);
    const r = await issueCoupon({
      templateId: template.id,
      count: n,
      memberId: bindMode === "member" ? memberId : null,
    });
    setPending(false);
    if (r.ok) {
      setResultCodes(r.codes);
      toast.success(`已发放 ${r.issuedCount} 张`);
      onDone();
    } else {
      toast.error(r.error);
    }
  };

  const close = () => {
    setOpen(false);
    setCount("1");
    setMemberQuery("");
    setMemberId(null);
    setResultCodes(null);
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Send className="h-3.5 w-3.5" />
        发券
      </Button>
      <Dialog open={open} onOpenChange={(v) => !v && close()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>发放券 · {template.name}</DialogTitle>
            <DialogDescription>
              已发 {template.issuedCount} / {template.totalCount === -1 ? "不限" : template.totalCount}，有效期至{" "}
              {new Date(template.endAt).toLocaleDateString("zh-CN")}
            </DialogDescription>
          </DialogHeader>

          {resultCodes ? (
            <div className="space-y-3">
              <div className="text-caption text-muted-foreground">券码已生成，可复制发给会员：</div>
              <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl bg-muted/40 p-3">
                {resultCodes.map((c) => (
                  <div key={c} className="flex items-center justify-between rounded-lg bg-card px-3 py-1.5">
                    <span className="font-mono text-sm font-semibold">{c}</span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        void navigator.clipboard.writeText(c);
                        toast.success("已复制： " + c);
                      }}
                    >
                      <Copy className="h-4 w-4" />
                      复制
                    </Button>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <Button onClick={close}>
                  <Check className="h-4 w-4" />
                  完成
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <Label>发放数量</Label>
                <Input type="number" min={1} max={100} value={count} onChange={(e) => setCount(e.target.value)} />
              </div>
              <div>
                <Label>归属</Label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBindMode("none");
                      setMemberId(null);
                    }}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-body",
                      bindMode === "none" ? "border-primary bg-primary-soft" : "border-input"
                    )}
                  >
                    不绑定（会员可领）
                  </button>
                  <button
                    type="button"
                    onClick={() => setBindMode("member")}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-body",
                      bindMode === "member" ? "border-primary bg-primary-soft" : "border-input"
                    )}
                  >
                    指定会员
                  </button>
                </div>
              </div>
              {bindMode === "member" && (
                <MemberPicker
                  query={memberQuery}
                  onQuery={setMemberQuery}
                  onPick={setMemberId}
                  selectedId={memberId}
                />
              )}
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={close}>
                  <X className="h-4 w-4" />
                  取消
                </Button>
                <Button onClick={() => void submit()} disabled={pending || (bindMode === "member" && !memberId)}>
                  <Send className="h-4 w-4" />
                  {pending ? "发放中…" : "发放"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MemberPicker({
  query,
  onQuery,
  onPick,
  selectedId,
}: {
  query: string;
  onQuery: (v: string) => void;
  onPick: (id: string) => void;
  selectedId: string | null;
}) {
  const [results, setResults] = useState<{ id: string; name: string; phone: string }[]>([]);
  const [, startTransition] = useTransition();

  useEffect(() => {
    if (!query.trim()) {
      startTransition(() => setResults([]));
      return;
    }
    const q = query.trim().toLowerCase();
    void listMembers().then((list) =>
      setResults(
        list
          .filter((m) => m.name.toLowerCase().includes(q) || m.phone.includes(q))
          .slice(0, 6)
      )
    );
  }, [query]);

  return (
    <div className="space-y-2">
      <Input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="搜索会员（姓名 / 手机号）" />
      <div className="max-h-40 space-y-1 overflow-y-auto">
        {results.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onPick(m.id)}
            className={cn(
              "flex w-full items-center justify-between rounded-lg border px-3 py-1.5 text-body",
              selectedId === m.id ? "border-primary bg-primary-soft" : "border-border/60 hover:bg-secondary"
            )}
          >
            <span>{m.name}</span>
            <span className="text-caption text-muted-foreground">{m.phone}</span>
          </button>
        ))}
      </div>
    </div>
  );
}