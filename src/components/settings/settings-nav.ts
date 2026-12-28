// 系统设置导航注册表：路由 section 与文案的唯一来源。
// 纯数据文件，可被服务端（generateStaticParams）与客户端（二级导航）共用。

export const SETTINGS_SECTION_IDS = [
  "store",
  "staff",
  "cashier",
  "member-rules",
  "storage",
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
};

/**
 * 6 个子页按「主体 → 业务规则 → 系统维护」排列：
 * 主体档案（门店与账号、员工名册）→ 业务规则（寄养计费、会员与等级）→ 维护与偏好（数据备份、界面外观）。
 */
export const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  {
    id: "store",
    label: "门店与账号",
    description: "门店名称、联系电话与登录账号的头像、昵称；账号资料仅保存在本机，用于顶栏身份展示。",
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
  },
  {
    id: "appearance",
    label: "界面外观",
    description: "界面明暗与品牌色。改动即时生效并自动保存，全店统一。",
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
