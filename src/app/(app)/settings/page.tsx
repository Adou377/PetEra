import { SettingsSectionView } from "@/components/settings/settings-section-view";
import { DEFAULT_SETTINGS_SECTION } from "@/components/settings/settings-nav";

export const metadata = {
  title: "系统设置 · 宠纪 PetEra",
};

// 旧入口 /settings 保持有效（侧栏 href 与历史深链都不回退），默认展示门店与账号
export default function SettingsPageRoute() {
  return <SettingsSectionView section={DEFAULT_SETTINGS_SECTION} />;
}
