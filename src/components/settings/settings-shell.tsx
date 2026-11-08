"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ArrowLeft, Lock } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/providers/auth-provider";
import { cn } from "@/lib/utils";
import {
  SETTINGS_NAV_ITEMS,
  findSettingsSection,
  resolveSettingsSection,
  settingsSectionHref,
  type SettingsNavItem,
} from "@/components/settings/settings-nav";
import { SettingsDataProvider } from "@/components/settings/settings-data-provider";
import {
  UnsavedGuardProvider,
  useUnsavedNavigation,
} from "@/components/settings/unsaved-guard";

/**
 * 系统设置外壳：页内左侧二级导航 + 当前子页标题/说明。
 * - 侧栏只保留「系统设置」一个入口，7 个子页在页内平铺（不再分组）
 * - Provider 与未保存保护挂在 layout 层，切换子页时不重复拉取、不丢守卫状态
 */
export function SettingsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const section = resolveSettingsSection(pathname);
  const activeItem = findSettingsSection(section);
  const canManageSettings =
    user?.role === "BOSS" || (user?.permissions ?? []).includes("settings.manage");

  if (user && !canManageSettings) {
    return <SettingsPermissionDenied />;
  }

  return (
    <UnsavedGuardProvider>
      <SettingsDataProvider>
        <div className="flex flex-col gap-6 lg:flex-row lg:gap-8">
          <aside className="shrink-0 lg:sticky lg:top-0 lg:mb-0 lg:w-44 lg:self-start">
            <nav aria-label="系统设置子页" className="lg:pb-6">
              <div className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-0.5 lg:overflow-visible lg:pb-0">
                {SETTINGS_NAV_ITEMS.map((item) => (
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
        "relative block whitespace-nowrap rounded-r-md border-l-2 px-3 py-2 text-[13px] leading-5 transition-colors",
        active
          ? "border-primary bg-primary-soft font-medium text-primary"
          : "border-transparent text-muted-foreground hover:bg-secondary hover:text-foreground"
      )}
    >
      {item.label}
    </Link>
  );
}

function SettingsPermissionDenied() {
  return (
    <div className="max-w-xl rounded-xl bg-card p-6 ring-1 ring-foreground/10">
      <div className="flex items-center gap-2 text-title">
        <Lock className="h-4 w-4 text-muted-foreground" />
        没有系统设置权限
      </div>
      <p className="mt-2 text-caption leading-relaxed text-muted-foreground">
        当前账号未被授予「系统设置」权限。请使用老板账号，或让老板在
        「系统设置 → 员工与权限」中为本账号开启「系统设置」。
      </p>
      <Link href="/dashboard" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-4 w-fit")}>
        <ArrowLeft className="h-3.5 w-3.5" />
        返回经营看板
      </Link>
    </div>
  );
}
