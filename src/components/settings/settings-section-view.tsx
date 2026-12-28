"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StoragePanel } from "@/components/settings/storage-panel";
import { StoreSection } from "@/components/settings/sections/store-section";
import { CashierSection } from "@/components/settings/sections/cashier-section";
import { MemberRulesSection } from "@/components/settings/sections/member-rules-section";
import { StaffSection } from "@/components/settings/sections/staff-section";
import { AppearanceSection } from "@/components/settings/sections/appearance-section";
import {
  DEFAULT_SETTINGS_SECTION,
  resolveSettingsSectionId,
  settingsSectionHref,
  type SettingsSectionId,
} from "@/components/settings/settings-nav";

/** 子页内容分发：历史别名归一到同一视图，storage 直接复用原面板 */
export function SettingsSectionView({ section }: { section: string }) {
  const id = resolveSettingsSectionId(section);
  if (!id) return <UnknownSection section={section} />;
  return renderSection(id);
}

function renderSection(section: SettingsSectionId) {
  switch (section) {
    case "store":
      return <StoreSection />;
    case "cashier":
      return <CashierSection />;
    case "member-rules":
      return <MemberRulesSection />;
    case "staff":
      return <StaffSection />;
    case "storage":
      return <StoragePanel />;
    case "appearance":
      return <AppearanceSection />;
    default:
      return <UnknownSection section={section} />;
  }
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
