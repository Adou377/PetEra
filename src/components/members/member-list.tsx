"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Search, LayoutGrid, List, PawPrint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/ui/select-field";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { MEMBER_LOOKUP_HINT } from "@/lib/contract/member-lookup";
import { MemberCard } from "./member-card";
import { VirtualCardGrid } from "./member-card-grid";
import { MemberTable } from "./member-table";
import { NewMemberDialog } from "./new-member-dialog";

export type MemberListItem = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  remark: string | null;
  memberLevel: string;
  levelLabel: string;
  // 等级视觉（后端派生一次，渲染层只消费）
  /** 等级序号，0-based */
  levelRank: number;
  /** 等级总数 */
  levelTotal: number;
  /** 金属族 1..5 */
  levelFamily: number;
  /** 印记形态 1..5 */
  levelCraft: number;
  /** 族间插值比例 0..1 */
  levelMix: number;
  memberExpiresAt: string | null;
  benefitStatus: MemberBenefitStatus;
  benefitReason: string | null;
  balance: number;
  giftBalance: number;
  accumulatedDiscount: number;
  petCount: number;
  petNames: string[];
  createdAt: string;
};

// 视图偏好持久化：客户偏好表格视图时无需每次重新切换。
// 参照 sidebar 的 useSyncExternalStore 模式，避免水合不一致与 effect 内 setState
const VIEW_STORAGE_KEY = "petEra.members.view";

type MemberView = "card" | "table";

const viewListeners = new Set<() => void>();

function getViewSnapshot(): string {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) ?? "card";
  } catch {
    return "card";
  }
}

function subscribeView(listener: () => void) {
  viewListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    viewListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function writeViewPreference(view: MemberView) {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // 存储不可用时视图偏好仅当次会话生效
  }
  viewListeners.forEach((notify) => notify());
}

function useMemberView(): [MemberView, (v: MemberView) => void] {
  const snapshot = useSyncExternalStore(subscribeView, getViewSnapshot, () => "card");
  const setView = useCallback((v: MemberView) => writeViewPreference(v), []);
  return [snapshot === "table" ? "table" : "card", setView];
}

export function MemberList({
  initialMembers,
}: {
  initialMembers: MemberListItem[];
}) {
  const [query, setQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState<string>("ALL");
  const [view, switchView] = useMemberView();
  const [newMemberOpen, setNewMemberOpen] = useState(false);
  const [announce, setAnnounce] = useState("");
  const openDetail = useMemberDetailStore((s) => s.openDetail);
  const scrollRef = useRef<HTMLDivElement | null>(null);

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
        (m.wechat?.toLowerCase().includes(q) ?? false) ||
        // 支持按宠物名搜索：任意一只宠物命中即视为匹配
        m.petNames.some((p) => p.toLowerCase().includes(q));
      const matchesLevel =
        levelFilter === "ALL" || m.memberLevel === levelFilter;
      return matchesQuery && matchesLevel;
    });
  }, [initialMembers, query, levelFilter]);

  // 筛选 / 切视图后回到列表顶部，避免停在旧内容的滚动位置
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [query, levelFilter, view]);

  // 结果计数 debounce 播报：避免逐字输入时读屏刷屏
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAnnounce(
        filtered.length !== initialMembers.length
          ? `找到 ${filtered.length} 位会员，全店共 ${initialMembers.length} 位`
          : `找到 ${filtered.length} 位会员`
      );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [filtered.length, initialMembers.length, query, levelFilter]);

  return (
    <>
      <span
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {announce}
      </span>
      <span id="member-list-keyboard-hint" className="sr-only">
        方向键在会员间移动，回车查看详情
      </span>

      {/* 顶部工具区：固定不滚动 */}
      <ListPageHeader>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-72 max-w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={MEMBER_LOOKUP_HINT}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <SelectField
            value={levelFilter}
            onValueChange={(v) => setLevelFilter(v)}
            options={levelFilterOptions}
            placeholder="等级筛选"
            size="sm"
            className="w-36"
          />

          {/* 视图切换：全站统一 Tabs（胶囊 + 滑动指示器） */}
          <Tabs
            value={view}
            onValueChange={(v) => switchView(v as MemberView)}
            className="ml-auto"
          >
            <TabsList className="h-9 p-0.5">
              <TabsTrigger value="card" className="h-8 px-2.5 text-caption">
                <LayoutGrid className="h-3.5 w-3.5" />
                卡片
              </TabsTrigger>
              <TabsTrigger value="table" className="h-8 px-2.5 text-caption">
                <List className="h-3.5 w-3.5" />
                表格
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </ListPageHeader>

      {/* 数据区：内部滚动，虚拟滚动承载全量会员（无分页） */}
      <DataTableShell
        className={
          view === "card"
            ? // 卡片视图：外壳透明无边框，且必须去掉圆角裁切——
              // 否则 rounded-2xl 的 overflow-hidden 会切掉贴角的
              // 首张卡左上角与末张卡右上角（裁切曲线盖过卡片 8px 圆角）
              "border-0 bg-transparent rounded-none overflow-visible"
            : undefined
        }
      >
        <DataTableBody
          ref={scrollRef}
          aria-describedby="member-list-keyboard-hint"
          className={cn(
            view === "card" ? "pr-1" : undefined,
            // 虚拟滚动内容高度由内层绝对定位撑起，需建立定位上下文
            "relative",
            // 表格视图的凹陷表头沿用会员中心表面 token
            // （卡片 v3.1 已改为 1px 分隔线，不再有凹陷账册带）
            "[&_thead_th]:bg-surface-sunken [&_thead_th]:border-hairline"
          )}
        >
          {initialMembers.length === 0 ? (
            <DataTableState>
              <EmptyState
                icon={<PawPrint className="h-5 w-5" />}
                title="还没有会员档案"
                hint="点击「新建会员」录入第一位会员"
                action={
                  <Button size="md" onClick={() => setNewMemberOpen(true)}>
                    新建会员
                  </Button>
                }
              />
            </DataTableState>
          ) : filtered.length === 0 ? (
            <DataTableState>
              <EmptyState
                icon={<PawPrint className="h-5 w-5" />}
                title="没有匹配的会员"
                hint="清空搜索词或切回「全部等级」"
                action={
                  <Button
                    variant="outline"
                    size="md"
                    onClick={() => {
                      setQuery("");
                      setLevelFilter("ALL");
                    }}
                  >
                    清空筛选
                  </Button>
                }
              />
            </DataTableState>
          ) : view === "card" ? (
            <VirtualCardGrid
              count={filtered.length}
              scrollRef={scrollRef}
              onKeyDownNav
              renderCard={(index) => (
                <MemberCard
                  member={filtered[index]}
                  index={index}
                  onOpen={() => openDetail(filtered[index].id)}
                />
              )}
            />
          ) : (
            <MemberTable
              members={filtered}
              scrollRef={scrollRef}
              onOpen={openDetail}
            />
          )}
        </DataTableBody>

        {filtered.length > 0 && (
          <DataTableFooter
            className={view === "card" ? "border-0 bg-transparent px-0" : undefined}
          >
            <p className="text-caption text-muted-foreground">
              共 {filtered.length} 位会员
              {filtered.length !== initialMembers.length &&
                `（已筛选，全店 ${initialMembers.length} 位）`}
            </p>
          </DataTableFooter>
        )}
      </DataTableShell>

      <NewMemberDialog open={newMemberOpen} onOpenChange={setNewMemberOpen} />
    </>
  );
}
