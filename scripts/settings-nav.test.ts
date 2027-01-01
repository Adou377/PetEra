// 系统设置导航口径单测：云端模式（CLOUD）隐藏仅本机可用的「数据备份」，本机模式（LOCAL）隐藏仅云端可用的「审计日志」，浏览器端隐藏仅桌面端的「云端迁移」。
// 跑法：npm run test:unit（或 npx tsx scripts/settings-nav.test.ts）
import {
  SETTINGS_SECTION_IDS,
  isSettingsSectionAvailable,
  resolveSettingsSectionId,
  visibleSettingsNavItems,
} from "@/components/settings/settings-nav";

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}

function eq<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}

function ids(mode: "LOCAL" | "CLOUD" | null, isDesktop: boolean): string[] {
  return visibleSettingsNavItems({ mode, isDesktop }).map((item) => item.id);
}

console.log("\n系统设置导航");

check("云端模式桌面端：隐藏「数据备份」，保留「审计日志」与「云端迁移」", () => {
  const list = ids("CLOUD", true);
  eq(list.includes("storage"), false, "云端模式不应出现 storage");
  eq(list.includes("audit"), true, "云端模式应出现 audit");
  eq(list.includes("cloud-import"), true, "桌面端应保留 cloud-import");
  eq(list.length, SETTINGS_SECTION_IDS.length - 1, "子页数量");
});

check("本机模式桌面端：隐藏「审计日志」，保留「数据备份」与「云端迁移」", () => {
  const list = ids("LOCAL", true);
  eq(list.includes("audit"), false, "本机模式不应出现 audit");
  eq(list.includes("storage"), true, "本机模式应出现 storage");
  eq(list.includes("cloud-import"), true, "桌面端应出现 cloud-import");
  eq(list.length, SETTINGS_SECTION_IDS.length - 1, "子页数量");
});

check("云端模式浏览器端：同时隐藏「数据备份」与「云端迁移」，保留「审计日志」", () => {
  const list = ids("CLOUD", false);
  eq(list.includes("storage"), false, "浏览器端不应出现 storage");
  eq(list.includes("cloud-import"), false, "浏览器端不应出现 cloud-import");
  eq(list.includes("audit"), true, "云端模式浏览器端应出现 audit");
  eq(list.length, SETTINGS_SECTION_IDS.length - 2, "子页数量");
  eq(list.includes("store"), true, "浏览器端应保留 store");
  eq(list.includes("appearance"), true, "浏览器端应保留 appearance");
});

check("模式未定按桌面端水合快照，避免首帧闪烁", () => {
  eq(visibleSettingsNavItems({ mode: null, isDesktop: true }).length, SETTINGS_SECTION_IDS.length, "null 模式子页数量");
});

check("深链拦截：云端模式拒绝 storage，本机模式拒绝 audit，浏览器端拒绝 storage 与 cloud-import", () => {
  eq(isSettingsSectionAvailable("storage", { mode: "CLOUD", isDesktop: true }), false, "云端模式 storage");
  eq(isSettingsSectionAvailable("storage", { mode: "LOCAL", isDesktop: true }), true, "本机模式 storage");
  eq(isSettingsSectionAvailable("audit", { mode: "LOCAL", isDesktop: true }), false, "本机模式 audit");
  eq(isSettingsSectionAvailable("audit", { mode: "CLOUD", isDesktop: true }), true, "云端模式桌面端 audit");
  eq(isSettingsSectionAvailable("audit", { mode: "CLOUD", isDesktop: false }), true, "云端模式浏览器端 audit");
  eq(isSettingsSectionAvailable("cloud-import", { mode: "CLOUD", isDesktop: true }), true, "桌面端 cloud-import");
  eq(isSettingsSectionAvailable("cloud-import", { mode: "CLOUD", isDesktop: false }), false, "浏览器端 cloud-import");
  eq(isSettingsSectionAvailable("store", { mode: "CLOUD", isDesktop: false }), true, "浏览器端 store");
});

check("静态路由仍包含 audit、storage 与 cloud-import，保证静态导出可用", () => {
  eq(resolveSettingsSectionId("audit"), "audit", "audit 路由 ID");
  eq(resolveSettingsSectionId("storage"), "storage", "storage 路由 ID");
  eq(resolveSettingsSectionId("cloud-import"), "cloud-import", "cloud-import 路由 ID");
});

console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
if (failures.length > 0) {
  for (const f of failures) console.error(`\n${f}`);
  process.exit(1);
}
