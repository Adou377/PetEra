"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StoragePanel } from "@/components/settings/storage-panel";
import { CloudImportSection } from "@/components/settings/sections/cloud-import-section";
import { StoreSection } from "@/components/settings/sections/store-section";
import { AuditLogSection } from "@/components/settings/sections/audit-log-section";
import { CashierSection } from "@/components/settings/sections/cashier-section";
import { MemberRulesSection } from "@/components/settings/sections/member-rules-section";
import { StaffSection } from "@/components/settings/sections/staff-section";
import { AppearanceSection } from "@/components/settings/sections/appearance-section";
import { useAuth } from "@/providers/auth-provider";
import { useIsDesktop } from "@/lib/use-is-desktop";
import {
  DEFAULT_SETTINGS_SECTION,
  findSettingsSection,
  isSettingsSectionAvailable,
  resolveSettingsSectionId,
  settingsSectionHref,
  type SettingsSectionId,
} from "@/components/settings/settings-nav";

/** 子页内容分发：历史别名归一到同一视图；按运行环境不可用的子页（云端模式数据备份、本机模式审计日志、浏览器端云端迁移）拦截为说明页 */
export function SettingsSectionView({ section }: { section: string }) {
  const id = resolveSettingsSectionId(section);
  const { mode } = useAuth();
  const isDesktop = useIsDesktop();
  if (!id) return <UnknownSection section={section} />;
  if (!isSettingsSectionAvailable(id, { mode, isDesktop })) {
    return <UnavailableSection section={id} />;
  }
  return renderSection(id);
}

function renderSection(section: SettingsSectionId) {
  switch (section) {
    case "store":
      return <StoreSection />;
    case "audit":
      return <AuditLogSection />;
    case "cashier":
      return <CashierSection />;
    case "member-rules":
      return <MemberRulesSection />;
    case "staff":
      return <StaffSection />;
    case "storage":
      return <StoragePanel />;
    case "cloud-import":
      return <CloudImportSection />;
    case "appearance":
      return <AppearanceSection />;
    default:
      return <UnknownSection section={section} />;
  }
}

// 当前运行环境不支持的子页：旧深链（云端模式 /settings/storage、浏览器端 /settings/cloud-import）给出明确说明并引导回默认入口
function UnavailableSection({ section }: { section: SettingsSectionId }) {
  const item = findSettingsSection(section);
  const reason =
    section === "storage"
      ? "本机数据库位置、手动备份与恢复仅在本机模式提供；云端模式数据保存在云端，无需在本机备份。"
      : section === "audit"
        ? "审计日志仅记录云端模式下的敏感操作，本机模式不提供审计记录查看。"
        : section === "cloud-import"
          ? "云端迁移依赖本机数据库与桌面端能力，仅桌面客户端提供；浏览器端没有本机数据，可直接在云端模式开始经营。"
          : "该设置仅在本机模式的桌面客户端提供。";
  return (
    <div className="max-w-xl rounded-xl bg-card p-6 ring-1 ring-foreground/10">
      <h2 className="text-title font-semibold">当前环境不提供「{item?.label ?? "该功能"}」</h2>
      <p className="mt-2 text-caption leading-relaxed text-muted-foreground">
        {reason} 请从左侧选择需要的设置，或回到默认的「门店与账号」。
      </p>
      <Button
        variant="primary"
        size="sm"
        render={<Link href={settingsSectionHref(DEFAULT_SETTINGS_SECTION)} />}
        className="mt-4 w-fit"
      >
        前往门店与账号
        <ArrowRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

// 静态导出下 app:// 协议无法依赖 notFound() 兜底，未知子页用自建卡片引导回到有效入口
function UnknownSection({ section }: { section: string }) {
  return (
    <div className="max-w-xl rounded-xl bg-card p-6 ring-1 ring-foreground/10">
      <h2 className="text-title font-semibold">这个设置页不存在</h2>
      <p className="mt-2 text-caption leading-relaxed text-muted-foreground">
        「{section}」不是有效的设置页，可能是链接过期或版本升级后入口已调整。请从左侧选择需要的设置，
        或回到默认的「门店与账号」。
      </p>
      <Button
        variant="primary"
        size="sm"
        render={<Link href={settingsSectionHref(DEFAULT_SETTINGS_SECTION)} />}
        className="mt-4 w-fit"
      >
        前往门店与账号
        <ArrowRight className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
