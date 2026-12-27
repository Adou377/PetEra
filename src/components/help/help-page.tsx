"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp,
  Bell,
  CalendarDays,
  Clock,
  HeartHandshake,
  Home as HomeIcon,
  Info,
  LayoutDashboard,
  List,
  Mail,
  Megaphone,
  Package,
  ReceiptText,
  Scissors,
  Settings,
  ShoppingCart,
  Sparkles,
  Users,
  Wallet,
  Archive,
  type LucideIcon,
} from "lucide-react";
import { BrandIcon } from "@/components/brand/brand-icon";
import { Button } from "@/components/ui/button";
import { LetterDialog } from "@/components/help/letter-dialog";
import {
  manualGroups,
  type ManualBlock,
  type ManualSection,
} from "@/components/help/help-content";
import { cn } from "@/lib/utils";

const SECTION_ICONS: Record<string, LucideIcon> = {
  start: Sparkles,
  pos: ReceiptText,
  members: Users,
  orders: ShoppingCart,
  appointments: CalendarDays,
  boarding: HomeIcon,
  shifts: Clock,
  reminders: Bell,
  services: Scissors,
  inventory: Archive,
  packages: Package,
  marketing: Megaphone,
  dashboard: LayoutDashboard,
  finance: Wallet,
  settings: Settings,
  support: HeartHandshake,
};

const ALL_SECTIONS: { id: string; title: string }[] = manualGroups.flatMap((g) =>
  g.sections.map((s) => ({ id: s.id, title: s.title }))
);

/** 滚动超过该距离后浮现「返回顶部」按钮 */
const BACK_TO_TOP_OFFSET = 400;

const emptySubscribe = () => () => {};

export function HelpPage() {
  const [active, setActive] = useState(ALL_SECTIONS[0].id);
  const [letterOpen, setLetterOpen] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  // 仅客户端为 true：静态导出预渲染阶段没有 document，不能渲染 portal
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const rootRef = useRef<HTMLDivElement>(null);

  // 从「查看使用手册」或外部链接进入时，滚动到对应锚点
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(hash)?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // 返回顶部按钮：跟随 AppShell 的 main 滚动容器，超过一定距离才浮现
  useEffect(() => {
    const main = rootRef.current?.closest("main");
    if (!main) return;
    const onScroll = () => setShowBackToTop(main.scrollTop > BACK_TO_TOP_OFFSET);
    onScroll();
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => main.removeEventListener("scroll", onScroll);
  }, []);

  // 目录高亮：取当前视口内最靠上的章节
  useEffect(() => {
    const elements = ALL_SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => el !== null
    );
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: "-12% 0px -72% 0px", threshold: [0, 1] }
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const goTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.history.replaceState(null, "", `#${id}`);
    setActive(id);
  };

  const scrollToTop = () => {
    rootRef.current?.closest("main")?.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div
      ref={rootRef}
      className="mx-auto flex w-full max-w-6xl items-start gap-10"
    >
      {/* 目录固定在侧边，页面滚动时保持不变 */}
      <aside className="sticky top-4 hidden w-52 shrink-0 lg:block">
        <div className="mb-3 flex items-center gap-2 text-caption font-medium text-muted-foreground">
          <List className="h-3.5 w-3.5" />
          目录
        </div>
        <nav className="max-h-[calc(100dvh-14rem)] space-y-4 overflow-y-auto pb-2 pr-2">
          {manualGroups.map((group) => (
            <div key={group.title}>
              <div className="px-2 pb-1 text-caption font-medium text-muted-foreground">
                {group.title}
              </div>
              <div className="space-y-0.5">
                {group.sections.map((section) => (
                  <TocButton
                    key={section.id}
                    id={section.id}
                    title={section.title}
                    active={active === section.id}
                    onClick={goTo}
                  />
                ))}
              </div>
            </div>
          ))}
        </nav>
      </aside>

      <div className="min-w-0 flex-1 space-y-6">
        <section className="rounded-2xl bg-primary-soft/40 p-6 ring-1 ring-primary/15 lg:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            <BrandIcon className="h-14 w-14 shrink-0" />
            <div className="min-w-0">
              <div className="text-caption font-medium tracking-wide text-primary-ink">
                帮助中心
              </div>
              <h1 className="mt-1 text-display">使用手册</h1>
              <p className="mt-2 max-w-2xl text-body leading-7 text-muted-foreground">
                从收银、会员到寄养、报表，这里按你每天真正会遇到的顺序，把宠纪 PetEra
                的用法讲清楚。第一次使用，建议先读一读下面这封信，再按章节照做一遍。
              </p>
              <div className="mt-4">
                <Button variant="outline" onClick={() => setLetterOpen(true)}>
                  <Mail className="h-4 w-4" />
                  致用户的一封信
                </Button>
              </div>
            </div>
          </div>
        </section>

        <details className="rounded-xl bg-card p-4 ring-1 ring-foreground/10 lg:hidden">
          <summary className="cursor-pointer text-label font-medium">查看目录</summary>
          <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
            {ALL_SECTIONS.map((section) => (
              <Button variant="text" size="sm" bareContent
                key={section.id}
                type="button"
                onClick={() => goTo(section.id)}
                className="rounded-md px-2 py-1.5 text-left text-caption text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                {section.title}
              </Button>
            ))}
          </div>
        </details>

        <SectionGroup
          title="开始使用"
          sections={manualGroups[0].sections}
        />

        <SectionGroup
          title="日常经营"
          sections={manualGroups[1].sections}
        />

        <SectionGroup
          title="商品货盘"
          sections={manualGroups[2].sections}
        />

        <SectionGroup
          title="数据与设置"
          sections={manualGroups[3].sections}
        />

        <SectionGroup
          title="关于"
          sections={manualGroups[4].sections}
        />

        <div className="pb-4 text-center text-caption text-muted-foreground">
          宠爱有纪，经营有据 · 宠纪 PetEra
        </div>
      </div>

      <LetterDialog open={letterOpen} onOpenChange={setLetterOpen} />

      {/* 返回顶部：滚动超过阈值后浮现，portal 到 body 避免被页面过渡容器影响 */}
      {mounted &&
        createPortal(
          <Button variant="text" size="md" shape="pill" bareContent pressFeedback={false}
            type="button"
            onClick={scrollToTop}
            aria-label="返回顶部"
            className={cn(
              "fixed right-8 bottom-6 z-40 flex h-10 w-10 items-center justify-center rounded-full bg-card text-foreground shadow-lg ring-1 ring-foreground/10 transition-all duration-200 hover:bg-secondary",
              showBackToTop
                ? "translate-y-0 opacity-100"
                : "pointer-events-none translate-y-2 opacity-0"
            )}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>,
          document.body
        )}
    </div>
  );
}

function TocButton({
  id,
  title,
  active,
  onClick,
}: {
  id: string;
  title: string;
  active: boolean;
  onClick: (id: string) => void;
}) {
  return (
    <Button variant="text" size="sm" bareContent
      type="button"
      onClick={() => onClick(id)}
      className={cn(
        "block w-full truncate rounded-lg px-2 py-1.5 text-left text-caption transition-colors",
        active
          ? "bg-primary-soft font-medium text-primary-ink"
          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
      )}
    >
      {title}
    </Button>
  );
}

function SectionGroup({ title, sections }: { title: string; sections: ManualSection[] }) {
  return (
    <div className="space-y-4">
      <h2 className="px-1 text-label font-semibold text-muted-foreground">{title}</h2>
      {sections.map((section) => (
        <SectionCard key={section.id} section={section} />
      ))}
    </div>
  );
}

function SectionCard({ section }: { section: ManualSection }) {
  return (
    <section
      id={section.id}
      className="scroll-mt-4 rounded-2xl bg-card p-6 ring-1 ring-foreground/10"
    >
      <div className="mb-5 flex items-start gap-3 border-b border-border/60 pb-4">
        <SectionIcon id={section.id} />
        <div className="min-w-0">
          <h3 className="text-title">{section.title}</h3>
          <p className="mt-0.5 text-caption text-muted-foreground">{section.summary}</p>
        </div>
      </div>
      <div className="space-y-3.5">
        {section.blocks.map((block, index) => (
          <BlockView key={index} block={block} />
        ))}
      </div>
    </section>
  );
}

function SectionIcon({ id }: { id: string }) {
  const Icon = SECTION_ICONS[id] ?? Sparkles;
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
      <Icon className="h-4 w-4" />
    </span>
  );
}

function BlockView({ block }: { block: ManualBlock }) {
  switch (block.kind) {
    case "h":
      return <div className="pt-1 text-label font-semibold text-foreground">{block.text}</div>;
    case "steps":
      return (
        <ol className="space-y-2.5">
          {block.items.map((item, index) => (
            <li key={index} className="flex gap-3">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary-ink">
                {index + 1}
              </span>
              <span className="text-body leading-6 text-foreground/85">{item}</span>
            </li>
          ))}
        </ol>
      );
    case "list":
      return (
        <ul className="space-y-2">
          {block.items.map((item, index) => (
            <li key={index} className="flex gap-2.5">
              <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-primary" />
              <span className="text-body leading-6 text-foreground/85">{item}</span>
            </li>
          ))}
        </ul>
      );
    case "note":
      return (
        <div className="flex gap-2.5 rounded-lg bg-primary-soft/50 px-3.5 py-3 text-[13px] leading-6 text-foreground/80">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-ink" />
          <span>{block.text}</span>
        </div>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg ring-1 ring-border/60">
          <table className="w-full min-w-[420px] text-body">
            <thead className="bg-secondary/60 text-caption text-muted-foreground">
              <tr>
                {block.headers.map((header) => (
                  <th key={header} className="px-3 py-2 text-left font-medium whitespace-nowrap">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr
                  key={rowIndex}
                  className="border-t border-border/40 text-foreground/85"
                >
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="px-3 py-2 whitespace-nowrap">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "p":
    default:
      return <p className="text-body leading-7 text-foreground/85">{block.text}</p>;
  }
}
