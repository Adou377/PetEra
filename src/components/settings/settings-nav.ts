// 系统设置导航注册表：路由 section 与文案的唯一来源。
// 纯数据文件，可被服务端（generateStaticParams）与客户端（二级导航）共用。

export const SETTINGS_SECTION_IDS = [
  "store",
  "cashier",
  "member-rules",
  "member-levels",
  "staff",
  "audit",
  "storage",
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export type SettingsNavItem = {
  id: SettingsSectionId;
  label: string;
  /** 子页标题下的一句说明：写清这项设置影响什么，避免用户靠猜 */
  description: string;
};

/**
 * 7 个子页平铺为单一列表：
 * - 数量在 7 个以内，一次扫描即可看完，分组标题反而打断阅读
 * - 现有「门店 / 会员 / 员工 / 数据」的归组牵强（审计日志不属于员工，备份单独成组只剩 1 项）
 * - 顺序按日常使用频率排列，而不是按概念分类
 */
export const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  {
    id: "store",
    label: "门店信息",
    description: "门店名称、联系电话与营业时间，用于小票、报表与提醒文案的抬头。",
  },
  {
    id: "cashier",
    label: "收银与提醒",
    description: "收银台的店员操作权限、启动提醒与寄养默认押金。",
  },
  {
    id: "member-rules",
    label: "会员规则",
    description: "会员有效期、到期提醒、权益判定与退卡规则，影响结算时的会员价与退款金额。",
  },
  {
    id: "member-levels",
    label: "等级与折扣",
    description: "会员等级的个数、充值/保级门槛与三类折扣，等级按配置动态生成。",
  },
  {
    id: "staff",
    label: "员工与权限",
    description: "员工账号的创建、启停与各模块权限点。",
  },
  {
    id: "audit",
    label: "审计日志",
    description: "关键写操作的留痕记录，用于事后追溯。",
  },
  {
    id: "storage",
    label: "存储与备份",
    description: "本地数据库位置、手动备份与恢复。",
  },
];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "store";

const SECTION_MAP = new Map<SettingsSectionId, SettingsNavItem>(
  SETTINGS_NAV_ITEMS.map((item) => [item.id, item])
);

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return SECTION_MAP.has(value as SettingsSectionId);
}

export function findSettingsSection(section: string): SettingsNavItem | null {
  return isSettingsSectionId(section) ? SECTION_MAP.get(section)! : null;
}

export function settingsSectionHref(section: SettingsSectionId): string {
  return `/settings/${section}`;
}

/** 从 /settings/xxx 解析当前子页；/settings 与未知路径回退到默认子页 */
export function resolveSettingsSection(pathname: string): SettingsSectionId {
  const segment = pathname.split("/").filter(Boolean)[1] ?? "";
  return isSettingsSectionId(segment) ? segment : DEFAULT_SETTINGS_SECTION;
}
