"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { StoragePanel } from "@/components/settings/storage-panel";
import { StoreSection } from "@/components/settings/sections/store-section";
import { CashierSection } from "@/components/settings/sections/cashier-section";
import { MemberRulesSection } from "@/components/settings/sections/member-rules-section";
import { MemberLevelsSection } from "@/components/settings/sections/member-levels-section";
import { StaffSection } from "@/components/settings/sections/staff-section";
import { AppearanceSection } from "@/components/settings/sections/appearance-section";
import {
  DEFAULT_SETTINGS_SECTION,
  isSettingsSectionId,
  settingsSectionHref,
  type SettingsSectionId,
} from "@/components/settings/settings-nav";

/** 子页内容分发：storage 直接复用原面板，其余为搬家后的独立子页 */
export function SettingsSectionView({ section }: { section: string }) {
  if (!isSettingsSectionId(section)) {
    return <UnknownSection section={section} />;
  }
  return renderSection(section);
}

function renderSection(section: SettingsSectionId) {
  switch (section) {
    case "store":
      return <StoreSection />;
    case "cashier":
      return <CashierSection />;
    case "member-rules":
      return <MemberRulesSection />;
    case "member-levels":
      return <MemberLevelsSection />;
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
        或回到默认的「门店信息」。
      </p>
      <Link
        href={settingsSectionHref(DEFAULT_SETTINGS_SECTION)}
        className={cn(buttonVariants({ size: "sm" }), "mt-4 w-fit")}
      >
        前往门店信息
        <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    </div>
  );
}
