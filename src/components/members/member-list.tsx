"use client";

import { useMemo, useState } from "react";
import { Search, LayoutGrid, List } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/ui/select-field";
import { Pagination, usePageSize } from "@/components/ui/pagination";
import {
  DataTableBody,
  DataTableFooter,
  DataTableShell,
  DataTableState,
  ListPageHeader,
} from "@/components/layout/list-page";
import { useMemberDetailStore } from "@/stores/member-detail";
import { cn } from "@/lib/utils";
import type { MemberBenefitStatus } from "@/lib/contract/members";
import { BenefitRibbon, getBenefitRibbon } from "./benefit-ribbon";

export type MemberListItem = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  remark: string | null;
  memberLevel: string;
  levelLabel: string;
  memberExpiresAt: string | null;
  benefitStatus: MemberBenefitStatus;
  benefitReason: string | null;
  balance: number;
  giftBalance: number;
  accumulatedDiscount: number;
  petCount: number;
  createdAt: string;
};

const levelColors: Record<string, string> = {
  NORMAL: "bg-secondary text-muted-foreground",
  SILVER: "bg-[#eef1f5] text-[#5b7fb5]",
  GOLD: "bg-[#fdf3e3] text-[#b8860b]",
  DIAMOND: "bg-[#f3eefb] text-[#7c5bb5]",
};

export function MemberList({
  initialMembers,
}: {
  initialMembers: MemberListItem[];
}) {
  const [query, setQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState<string>("ALL");
  const [view, setView] = useState<"card" | "table">("card");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize();
  const openDetail = useMemberDetailStore((s) => s.openDetail);

  // 筛选选项由后端返回的等级文案派生，跟随门店等级配置变化
  const levelFilterOptions = useMemo(() => {
    const labels = new Map<string, string>();
    for (const m of initialMembers) {
      if (!labels.has(m.memberLevel)) labels.set(m.memberLevel, m.levelLabel);
    }
    return [
      { value: "ALL", label: "全部等级" },
      ...Array.from(labels, ([value, label]) => ({ value, label })),
    ];
  }, [initialMembers]);

  const filtered = useMemo(() => {
    return initialMembers.filter((m) => {
      const q = query.trim().toLowerCase();
      const matchesQuery =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.phone.includes(q) ||
        (m.wechat?.toLowerCase().includes(q) ?? false);
      const matchesLevel =
        levelFilter === "ALL" || m.memberLevel === levelFilter;
      return matchesQuery && matchesLevel;
    });
  }, [initialMembers, query, levelFilter]);

  // 客户端分页：搜索 / 等级筛选后重新分页，页码越界时自动收敛到最后一页
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const levelBadge = (level: string, label: string) => (
    <Badge
      variant="secondary"
      className={cn(
        "rounded-md px-2 py-0.5",
        levelColors[level] ?? "bg-secondary text-muted-foreground"
      )}
    >
      {label}
    </Badge>
  );

  return (
    <>
      {/* 顶部工具区：固定不滚动 */}
      <ListPageHeader>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-72 max-w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="搜索姓名 / 手机号 / 微信"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              className="pl-9"
            />
          </div>
          <SelectField
            value={levelFilter}
            onValueChange={(v) => {
              setLevelFilter(v);
              setPage(1);
            }}
            options={levelFilterOptions}
            placeholder="等级筛选"
            size="sm"
            className="w-36"
          />

          <div className="ml-auto flex items-center gap-1 rounded-lg border border-border/60 bg-card p-0.5">
            <Button
              variant="ghost"
              size="icon"
              className={cn("h-8 w-8", view === "card" && "bg-secondary")}
              onClick={() => {
                setView("card");
                setPage(1);
              }}
              title="卡片视图"
            >
              <LayoutGrid className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className={cn("h-8 w-8", view === "table" && "bg-secondary")}
              onClick={() => {
                setView("table");
                setPage(1);
              }}
              title="表格视图"
            >
              <List className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </ListPageHeader>

      {/* 数据区：内部滚动，分页固定在底部 */}
      <DataTableShell
        className={view === "card" ? "border-0 bg-transparent" : undefined}
      >
        <DataTableBody className={view === "card" ? "pr-1" : undefined}>
          {filtered.length === 0 ? (
            <DataTableState>
              <div className="mb-1 text-4xl">🐾</div>
              <p>
                {initialMembers.length === 0
                  ? "还没有会员，去添加第一位吧"
                  : "没有匹配的会员"}
              </p>
            </DataTableState>
          ) : view === "card" ? (
            <div className="grid grid-cols-1 gap-4 pb-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visible.map((m) => {
                const hasRibbon = Boolean(getBenefitRibbon(m.benefitStatus));
                return (
                  <button
                    key={m.id}
                    onClick={() => openDetail(m.id)}
                    className="group relative overflow-hidden rounded-xl border border-border/60 bg-card p-5 text-left shadow-card transition-all hover:-translate-y-0.5 hover:shadow-popover"
                  >
                    <BenefitRibbon status={m.benefitStatus} />
                    <div
                      className={cn(
                        "flex items-start justify-between",
                        hasRibbon && "pl-10"
                      )}
                    >
                      <div>
                        <div className="text-title font-semibold">{m.name}</div>
                        <div className="mt-0.5 text-caption text-muted-foreground">
                          {m.phone}
                        </div>
                      </div>
                      {levelBadge(m.memberLevel, m.levelLabel)}
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border/50 pt-4">
                      <div>
                        <div className="text-caption text-muted-foreground">余额</div>
                        <div className="tabular mt-0.5 text-body font-medium">
                          ¥{m.balance.toFixed(2)}
                        </div>
                      </div>
                      <div>
                        <div className="text-caption text-muted-foreground">累计优惠</div>
                        <div className="tabular mt-0.5 text-body font-medium">
                          ¥{m.accumulatedDiscount.toFixed(2)}
                        </div>
                      </div>
                      <div>
                        <div className="text-caption text-muted-foreground">宠物</div>
                        <div className="tabular mt-0.5 text-body font-medium">
                          {m.petCount} 只
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="border-b border-border/60 bg-secondary/60">
                  <th className="px-4 py-3 text-left text-label text-muted-foreground">
                    会员
                  </th>
                  <th className="px-4 py-3 text-left text-label text-muted-foreground">
                    等级
                  </th>
                  <th className="px-4 py-3 text-right text-label text-muted-foreground">
                    到期日
                  </th>
                  <th className="px-4 py-3 text-right text-label text-muted-foreground">
                    累计优惠
                  </th>
                  <th className="px-4 py-3 text-right text-label text-muted-foreground">
                    储值余额
                  </th>
                  <th className="px-4 py-3 text-right text-label text-muted-foreground">
                    宠物
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => openDetail(m.id)}
                    className="cursor-pointer border-b border-border/40 transition-colors last:border-0 hover:bg-secondary/60"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium">{m.name}</div>
                      <div className="text-caption text-muted-foreground">
                        {m.phone}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {levelBadge(m.memberLevel, m.levelLabel)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {m.memberExpiresAt
                        ? new Date(m.memberExpiresAt).toLocaleDateString("zh-CN")
                        : "—"}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      ¥{m.accumulatedDiscount.toFixed(2)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      ¥{m.balance.toFixed(2)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {m.petCount} 只
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </DataTableBody>

        {filtered.length > 0 && (
          <DataTableFooter
            className={view === "card" ? "border-0 bg-transparent px-0" : undefined}
          >
            <Pagination
              page={currentPage}
              pageSize={pageSize}
              total={filtered.length}
              unit="位会员"
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </DataTableFooter>
        )}
      </DataTableShell>
    </>
  );
}
