// 系统设置导航注册表：路由 section 与文案的唯一来源。
// 纯数据文件，可被服务端（generateStaticParams）与客户端（二级导航）共用。

export const SETTINGS_SECTION_IDS = [
  "store",
  "audit",
  "staff",
  "cashier",
  "member-rules",
  "storage",
  "cloud-import",
  "appearance",
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

/**
 * 历史子页别名：会员规则与等级与折扣合并为「会员与等级」后，
 * 旧深链仍指向同一合并视图，静态导出下不产生 404。
 */
export const SETTINGS_SECTION_ALIASES: Record<string, SettingsSectionId> = {
  "member-levels": "member-rules",
};

export type SettingsNavItem = {
  id: SettingsSectionId;
  label: string;
  /** 子页标题下的一句说明：写清这项设置影响什么，避免用户靠猜 */
  description: string;
  /** 仅本机模式提供：云端模式不显示导航且不可访问（读写本机 SQLite 的功能在云端无意义） */
  localOnly?: boolean;
  /** 仅云端模式提供：本机模式不显示导航且不可访问（审计日志只在云端留痕） */
  cloudOnly?: boolean;
  /** 仅桌面客户端提供：浏览器端不显示导航且不可访问（需要本机数据 / IPC 能力） */
  desktopOnly?: boolean;
};

/**
 * 8 个子页按「主体 → 业务规则 → 系统维护」排列：
 * 主体档案（门店与账号、审计日志、员工名册）→ 业务规则（寄养计费、会员与等级）→ 维护与偏好（数据备份、云端迁移、界面外观）。
 * 其中「审计日志」为 cloudOnly：仅云端模式显示，本机模式隐藏；「数据备份」为 localOnly：云端模式隐藏，本机模式保留；
 * 「云端迁移」为 desktopOnly：浏览器端隐藏，桌面端保留。
 */
export const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  {
    id: "store",
    label: "门店与账号",
    description: "门店名称、联系电话与登录账号的头像、昵称；云端模式另提供成员权限、审计日志与数据导出。账号资料用于顶栏身份展示。",
  },
  {
    id: "audit",
    label: "审计日志",
    description: "成员变更、门店切换与数据导出、删除等敏感操作的留痕；仅云端模式提供，按当前门店隔离，仅本店老板可见。",
    cloudOnly: true,
  },
  {
    id: "staff",
    label: "员工名册",
    description: "员工档案与岗位信息，用于开单选人、预约/寄养指派与提成统计；不创建登录账号。",
  },
  {
    id: "cashier",
    label: "寄养计费",
    description: "寄养默认押金与笼位预设日价（预设价仅影响后续新增笼位）。",
  },
  {
    id: "member-rules",
    label: "会员与等级",
    description: "会员有效期、到期提醒、权益判定与退卡规则，以及等级门槛与三类折扣；影响结算时的会员价与退款金额。",
  },
  {
    id: "storage",
    label: "数据备份",
    description: "本地数据库位置、手动备份与恢复。",
    localOnly: true,
  },
  {
    id: "cloud-import",
    label: "云端迁移",
    description: "把本机模式数据一次性复制到当前云端模式下的门店（仅桌面端，空门店可用，不自动同步）。",
    desktopOnly: true,
  },
  {
    id: "appearance",
    label: "界面外观",
    description: "界面明暗与品牌色。改动即时生效并自动保存，仅本设备生效（多人多设备各自独立）。",
  },
];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "store";

const SECTION_MAP = new Map<SettingsSectionId, SettingsNavItem>(
  SETTINGS_NAV_ITEMS.map((item) => [item.id, item])
);

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return SECTION_MAP.has(value as SettingsSectionId);
}

/** 主 ID 与历史别名统一归一，供路由生成、metadata 与内容分发共用 */
export function resolveSettingsSectionId(value: string): SettingsSectionId | null {
  if (isSettingsSectionId(value)) return value;
  return SETTINGS_SECTION_ALIASES[value] ?? null;
}

export function findSettingsSection(section: string): SettingsNavItem | null {
  const id = resolveSettingsSectionId(section);
  return id ? SECTION_MAP.get(id) ?? null : null;
}

/** 运行模式：本机模式（LOCAL）/ 云端模式（CLOUD）；null 表示尚未取得会话 */
export type SettingsMode = "LOCAL" | "CLOUD" | null;

/** 判断设置子页可用性所需的运行环境 */
export type SettingsEnv = {
  mode: SettingsMode;
  /** 是否桌面客户端（浏览器端为 false） */
  isDesktop: boolean;
};

function isSettingsItemVisible(item: SettingsNavItem, env: SettingsEnv): boolean {
  if (env.mode === "CLOUD" && item.localOnly) return false;
  if (env.mode === "LOCAL" && item.cloudOnly) return false;
  if (!env.isDesktop && item.desktopOnly) return false;
  return true;
}

/**
 * 当前运行环境可见的子页（保持注册顺序）。
 * - localOnly 子页在云端模式（mode === "CLOUD"）隐藏
 * - cloudOnly 子页在本机模式（mode === "LOCAL"）隐藏
 * - desktopOnly 子页在浏览器端（isDesktop === false）隐藏
 * 模式未定时保持全量，避免首帧闪烁。
 */
export function visibleSettingsNavItems(env: SettingsEnv): SettingsNavItem[] {
  return SETTINGS_NAV_ITEMS.filter((item) => isSettingsItemVisible(item, env));
}

/** 某子页在当前运行环境下是否可访问（深链 /settings/storage、/settings/cloud-import 同样拦截） */
export function isSettingsSectionAvailable(
  section: SettingsSectionId,
  env: SettingsEnv
): boolean {
  const item = SECTION_MAP.get(section);
  return item ? isSettingsItemVisible(item, env) : false;
}

/** 静态导出下需要生成页面的全部路径（含历史别名） */
export const SETTINGS_ROUTE_IDS: string[] = [
  ...SETTINGS_SECTION_IDS,
  ...Object.keys(SETTINGS_SECTION_ALIASES),
];

export function settingsSectionHref(section: SettingsSectionId): string {
  return `/settings/${section}`;
}

/** 从 /settings/xxx 解析当前子页；/settings 与未知路径回退到默认子页 */
export function resolveSettingsSection(pathname: string): SettingsSectionId {
  const segment = pathname.split("/").filter(Boolean)[1] ?? "";
  return resolveSettingsSectionId(segment) ?? DEFAULT_SETTINGS_SECTION;
}
