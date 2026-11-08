"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import {
  ReceiptText,
  Users,
  CalendarDays,
  Home as HomeIcon,
  Package,
  LayoutDashboard,
  Settings,
  Scissors,
  Boxes,
  ShoppingCart,
  Clock,
  Store,
  Archive,
  ChevronDown,
  Wallet,
  Megaphone,
  BookOpen,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { BrandIcon } from "@/components/brand/brand-icon";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  bossOnly?: boolean;
};

type NavGroup = {
  title: string;
  icon: LucideIcon;
  items: NavItem[];
};

const STORAGE_KEY = "petera.sidebar.collapsed";

// 主功能区按模块折叠，独立入口（收银台 / 经营看板 / 系统设置）保持直达
const navGroups: NavGroup[] = [
  {
    title: "运营中枢",
    icon: Store,
    items: [
      { href: "/members", label: "会员中心", icon: Users },
      { href: "/orders", label: "订单中心", icon: ShoppingCart },
      { href: "/appointments", label: "预约管理", icon: CalendarDays },
      { href: "/boarding", label: "寄养管理", icon: HomeIcon },
      { href: "/shifts", label: "班次记录", icon: Clock, bossOnly: true },
      // P1-C：财务管理（仅老板）
      { href: "/finance", label: "财务管理", icon: Wallet, bossOnly: true },
    ],
  },
  {
    title: "商品货盘",
    icon: Boxes,
    items: [
      { href: "/services", label: "服务管理", icon: Scissors, bossOnly: true },
      { href: "/inventory", label: "库存管理", icon: Archive },
      { href: "/packages", label: "套餐管理", icon: Package },
      // P1-D：营销中心（仅老板）
      { href: "/marketing", label: "营销中心", icon: Megaphone, bossOnly: true },
    ],
  },
];

const isItemActive = (pathname: string, item: NavItem) =>
  pathname === item.href || pathname.startsWith(`${item.href}/`);

function NavLink({ item }: { item: NavItem }) {
  const pathname = usePathname();
  const active = isItemActive(pathname, item);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-body transition-colors",
        active
          ? "bg-primary-soft font-medium text-primary"
          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
      )}
    >
      <Icon className={cn("h-[18px] w-[18px]", active ? "text-primary" : "")} />
      <span>{item.label}</span>
    </Link>
  );
}

// 折叠状态持久化到 localStorage，默认全部展开
function parseCollapsed(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(list)
      ? list.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

// getSnapshot 返回原始字符串，保证多次渲染拿到相同引用
function getCollapsedSnapshot(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

const collapsedListeners = new Set<() => void>();

function subscribeCollapsed(listener: () => void) {
  collapsedListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    collapsedListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function setGroupCollapsed(key: string, collapsed: boolean) {
  const set = new Set(parseCollapsed(getCollapsedSnapshot()));
  if (collapsed) set.add(key);
  else set.delete(key);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    /* ignore */
  }
  collapsedListeners.forEach((notify) => notify());
}

function useGroupCollapsed(key: string) {
  const snapshot = useSyncExternalStore(
    subscribeCollapsed,
    getCollapsedSnapshot,
    () => "[]"
  );
  return parseCollapsed(snapshot).includes(key);
}

function NavGroupView({ group, isBoss }: { group: NavGroup; isBoss: boolean }) {
  const pathname = usePathname();
  const items = group.items.filter((item) => !item.bossOnly || isBoss);
  const collapsed = useGroupCollapsed(group.title);
  const groupActive = items.some((item) => isItemActive(pathname, item));
  const Icon = group.icon;

  // 路由切换到该分组时自动展开，保证跳转后能看到对应菜单项
  useEffect(() => {
    if (groupActive) setGroupCollapsed(group.title, false);
  }, [pathname, groupActive, group.title]);

  return (
    <div>
      <button
        type="button"
        onClick={() => setGroupCollapsed(group.title, !collapsed)}
        aria-expanded={!collapsed}
        className={cn(
          "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-body transition-colors",
          groupActive
            ? "text-primary"
            : "text-muted-foreground hover:bg-secondary hover:text-foreground"
        )}
      >
        <Icon className={cn("h-[18px] w-[18px]", groupActive ? "text-primary" : "")} />
        <span className="flex-1 truncate text-left">{group.title}</span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-transform duration-200",
            collapsed ? "-rotate-90" : "rotate-0"
          )}
        />
      </button>

      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out",
          collapsed ? "grid-rows-[0fr]" : "grid-rows-[1fr]"
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="ml-2 mt-1 space-y-1 border-l border-border/60 pl-2">
            {items.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Sidebar() {
  const { user, refreshSession } = useAuth();
  const pathname = usePathname();
  const isBoss = user?.role === "BOSS";
  // 无 settings.manage 权限的店员不显示设置入口；直接访问设置页仍有页面级兜底
  const canManageSettings = isBoss || (user?.permissions ?? []).includes("settings.manage");

  // 路由切换时重新校验权限：老板给店员开通/收回 settings.manage 后无需重新登录
  useEffect(() => {
    void refreshSession();
  }, [pathname, refreshSession]);

  return (
    <aside className="material sticky top-[var(--titlebar-h,0px)] flex h-[calc(100vh_-_var(--titlebar-h,0px))] w-56 shrink-0 flex-col border-r-0 pt-6">
      <div className="flex items-center gap-2.5 px-5 pb-6">
        <BrandIcon className="h-10 w-10 select-none" />
        <div>
          <div className="text-title text-[15px] font-semibold leading-tight">
            宠纪 PetEra
          </div>
          <div className="text-caption text-muted-foreground">宠爱有纪，经营有据</div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-2">
        <NavLink item={{ href: "/pos", label: "收银台", icon: ReceiptText }} />
        <NavLink item={{ href: "/dashboard", label: "经营看板", icon: LayoutDashboard }} />
        {navGroups.map((group) => (
          <NavGroupView key={group.title} group={group} isBoss={isBoss} />
        ))}
        {canManageSettings ? (
          <NavLink item={{ href: "/settings", label: "系统设置", icon: Settings }} />
        ) : null}
      </nav>

      {/* 帮助中心：与业务模块分开，固定侧边栏底部，全员可见 */}
      <div className="border-t border-border/60 px-3 pt-2 pb-4">
        <NavLink item={{ href: "/help", label: "帮助中心", icon: BookOpen }} />
      </div>
    </aside>
  );
}