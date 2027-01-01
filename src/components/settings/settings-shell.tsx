"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  resolveSettingsSection,
  settingsSectionHref,
  visibleSettingsNavItems,
  type SettingsNavItem,
} from "@/components/settings/settings-nav";
import { useAuth } from "@/providers/auth-provider";
import { useIsDesktop } from "@/lib/use-is-desktop";
import { SettingsDataProvider } from "@/components/settings/settings-data-provider";
import {
  UnsavedGuardProvider,
  useUnsavedNavigation,
} from "@/components/settings/unsaved-guard";

/**
 * 系统设置外壳：页内左侧二级导航 + 当前子页标题/说明。
 * - 侧栏只保留「系统设置」一个入口，子页在页内平铺（不再分组）；联网版隐藏仅本机可用的「数据备份」，浏览器端隐藏仅桌面端的「云端迁移」
 * - Provider 与未保存保护挂在 layout 层，切换子页时不重复拉取、不丢守卫状态
 */
export function SettingsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { mode } = useAuth();
  const isDesktop = useIsDesktop();
  const items = visibleSettingsNavItems({ mode, isDesktop });
  const section = resolveSettingsSection(pathname);
  // 不可用子页的深链（/settings/storage、浏览器端 /settings/cloud-import）：标题与高亮也不落到已移除的子页
  const activeItem = items.find((item) => item.id === section) ?? null;

  return (
    <UnsavedGuardProvider>
      <SettingsDataProvider>
        <div className="flex flex-col gap-6 lg:flex-row lg:gap-8">
          <aside className="shrink-0 lg:sticky lg:top-0 lg:mb-0 lg:w-44 lg:self-start">
            <nav aria-label="系统设置子页" className="lg:pb-6">
              <div className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-0.5 lg:overflow-visible lg:pb-0">
                {items.map((item) => (
                  <SectionLink key={item.id} item={item} active={item.id === section} />
                ))}
              </div>
            </nav>
          </aside>

          <div className="min-w-0 flex-1">
            <header className="mb-5 border-b border-border/60 pb-4">
              <div className="text-caption text-muted-foreground">系统设置</div>
              <h1 className="mt-1 text-title">{activeItem?.label ?? "系统设置"}</h1>
              {activeItem ? (
                <p className="mt-1 text-caption leading-relaxed text-muted-foreground">
                  {activeItem.description}
                </p>
              ) : null}
            </header>
            {children}
          </div>
        </div>
      </SettingsDataProvider>
    </UnsavedGuardProvider>
  );
}

function SectionLink({ item, active }: { item: SettingsNavItem; active: boolean }) {
  const navigate = useUnsavedNavigation();
  const href = settingsSectionHref(item.id);

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        event.preventDefault();
        navigate(href);
      }}
      className={cn(
        "petera-link relative block whitespace-nowrap rounded-r-md border-l-2 px-3 py-2 text-[13px] leading-5",
        active
          ? "border-primary bg-primary-soft font-medium text-primary-ink"
          : "border-transparent text-muted-foreground hover:bg-secondary hover:text-foreground"
      )}
    >
      {item.label}
    </Link>
  );
}
