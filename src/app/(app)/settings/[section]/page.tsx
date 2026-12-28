import type { Metadata } from "next";
import { SettingsSectionView } from "@/components/settings/settings-section-view";
import {
  SETTINGS_ROUTE_IDS,
  findSettingsSection,
} from "@/components/settings/settings-nav";

// 静态导出：生成 6 个子页与历史别名路径，其余路径不参与预渲染
export const dynamicParams = false;

export function generateStaticParams() {
  return SETTINGS_ROUTE_IDS.map((section) => ({ section }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ section: string }>;
}): Promise<Metadata> {
  const { section } = await params;
  const item = findSettingsSection(section);
  return { title: `${item?.label ?? "系统设置"} · 宠纪 PetEra` };
}

export default async function SettingsSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  return <SettingsSectionView section={section} />;
}
