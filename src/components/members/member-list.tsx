"use client";

import { useMemo, useState } from "react";
import { Search, LayoutGrid, List } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/ui/select-field";
import { Pagination } from "@/components/ui/pagination";
import { useMemberDetailStore } from "@/stores/member-detail";
import { cn } from "@/lib/utils";
import { LEVELS } from "@/lib/member-level";

// 卡片视图按 4 列 × 3 行、表格视图按 20 行一页，保证翻页后版面完整
const CARD_PAGE_SIZE = 12;
const TABLE_PAGE_SIZE = 20;

export type MemberListItem = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  growthValue: number;
  balance: number;
  level: string;
  levelLabel: string;
  petCount: number;
  availablePoints: number;
  createdAt: string;
};

const levelColors: Record<string, string> = {
  NORMAL: "bg-secondary text-muted-foreground",
  SILVER: "bg-[#eef1f5] text-[#5b7fb5]",
  GOLD: "bg-[#fdf3e3] text-[#b8860b]",
  DIAMOND: "bg-[#f3eefb] text-[#7c5bb5]",
};

// 筛选选项直接由等级定义派生，保证选项值与徽标文案一致
const levelFilterOptions = [
  { value: "ALL", label: "全部等级" },
  ...LEVELS.map((level) => ({ value: level.key, label: level.label })),
];

export function MemberList({
  initialMembers,
}: {
  initialMembers: MemberListItem[];
}) {
  const [query, setQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState<string>("ALL");
  const [view, setView] = useState<"card" | "table">("card");
  const [page, setPage] = useState(1);
  const openDetail = useMemberDetailStore((s) => s.openDetail);

  const filtered = useMemo(() => {
    return initialMembers.filter((m) => {
      const q = query.trim().toLowerCase();
      const matchesQuery =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.phone.includes(q) ||
        (m.wechat?.toLowerCase().includes(q) ?? false);
      const matchesLevel =
        levelFilter === "ALL" || m.level === levelFilter;
      return matchesQuery && matchesLevel;
    });
  }, [initialMembers, query, levelFilter]);

  // 客户端分页：搜索 / 等级筛选后重新分页，页码越界时自动收敛到最后一页
  const pageSize = view === "card" ? CARD_PAGE_SIZE : TABLE_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const levelBadge = (level: string, label: string) => (
    <Badge
      variant="secondary"
      className={cn("rounded-md px-2 py-0.5", levelColors[level])}
    >
      {label}
    </Badge>
  );

  return (
    <div className="space-y-4">
      {/* 工具栏 */}
      <div className="flex items-center gap-3">
        <div className="relative w-72">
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

      {/* 空状态 */}
      {filtered.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card py-16">
          <div className="mb-3 text-4xl">🐾</div>
          <p className="text-body text-muted-foreground">
            {initialMembers.length === 0
              ? "还没有会员，去添加第一位吧"
              : "没有匹配的会员"}
          </p>
        </div>
      )}

      {/* 卡片视图 */}
      {view === "card" && filtered.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visible.map((m) => (
            <button
              key={m.id}
              onClick={() => openDetail(m.id)}
              className="group rounded-xl border border-border/60 bg-card p-5 text-left shadow-card transition-all hover:-translate-y-0.5 hover:shadow-popover"
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-title font-semibold">{m.name}</div>
                  <div className="mt-0.5 text-caption text-muted-foreground">
                    {m.phone}
                  </div>
                </div>
                {levelBadge(m.level, m.levelLabel)}
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border/50 pt-4">
                <div>
                  <div className="text-caption text-muted-foreground">成长值</div>
                  <div className="tabular mt-0.5 text-body font-medium">
                    {m.growthValue.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-caption text-muted-foreground">积分</div>
                  <div className="tabular mt-0.5 text-body font-medium">
                    {m.availablePoints.toLocaleString()}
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
          ))}
        </div>
      )}

      {/* 表格视图 */}
      {view === "table" && filtered.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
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
                  成长值
                </th>
                <th className="px-4 py-3 text-right text-label text-muted-foreground">
                  可用积分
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
                    {levelBadge(m.level, m.levelLabel)}
                  </td>
                  <td className="tabular px-4 py-3 text-right">
                    {m.growthValue.toLocaleString()}
                  </td>
                  <td className="tabular px-4 py-3 text-right">
                    {m.availablePoints.toLocaleString()}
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
        </div>
      )}

      {filtered.length > 0 && (
        <Pagination
          page={currentPage}
          pageSize={pageSize}
          total={filtered.length}
          unit="位会员"
          onPageChange={setPage}
        />
      )}
    </div>
  );
}
