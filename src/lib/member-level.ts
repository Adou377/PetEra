// 会员等级与权益判定（储值即会员）
// - 等级为完全配置驱动的列表（数量不限，至少 1 个基础等级），按充值门槛从低到高排序
// - key 一旦创建保持稳定（用于历史数据与订单追溯），label 可随时修改
// - 等级由「单笔充值本金」决定，落库在 Member.memberLevel；配置变更不影响已落库等级与历史订单金额
// - 权益状态（到期 / 余额 / 全额支付）为实时派生的纯函数，不落库
// 金额统一使用「分」整数运算

// 等级 key 为普通字符串：内置五级 NORMAL/SILVER/GOLD/PLATINUM/BLACK_GOLD 与新自定义 key 同等对待，
// 等级个数不再受固定枚举限制（内置默认配置见下方 LEVELS）。
// 历史 key DIAMOND 已由迁移 20270102222000_member_level_black_gold 重命名为 BLACK_GOLD；
// 历史自定义 key 走新自定义 key 同一路径（defaultLevelFor 回退为中性默认值）。

// 可编辑配置项（金额为分）
export type MemberLevelConfig = {
  key: string;
  label: string;
  // 达标充值金额（分，单笔本金门槛）
  rechargeThreshold: number;
  // 续费保级所需的单笔充值金额（分）
  renewThreshold: number;
  // 服务折扣率（0.95 = 9.5 折）
  serviceDiscount: number;
  // 商品折扣率
  productDiscount: number;
  // 寄养折扣率
  boardingDiscount: number;
};

export type MemberLevel = MemberLevelConfig;

// 内置默认等级（设置项未配置 / 配置损坏时使用）：
// 五级名称统一为「属性词 + 会员」：基础会员 → 白银会员 → 黄金会员 → 白金会员 → 黑金会员。
// 数量恰好 5 档时 resolveLevelVisuals 按位次输出整数族 1..5（暖铜 → 黑金）、无族间插值，
// 名称不参与取色，不会出现名称与金属族错配。
// key 与档位语义一一对应：NORMAL / SILVER / GOLD / PLATINUM / BLACK_GOLD（历史 DIAMOND 已迁移重命名）。
export const LEVELS: MemberLevel[] = [
  {
    key: "NORMAL",
    label: "基础会员",
    rechargeThreshold: 0,
    renewThreshold: 0,
    serviceDiscount: 1,
    productDiscount: 1,
    boardingDiscount: 1,
  },
  {
    key: "SILVER",
    label: "白银会员",
    rechargeThreshold: 50000,
    renewThreshold: 50000,
    serviceDiscount: 0.95,
    productDiscount: 0.98,
    boardingDiscount: 0.98,
  },
  {
    key: "GOLD",
    label: "黄金会员",
    rechargeThreshold: 200000,
    renewThreshold: 200000,
    serviceDiscount: 0.9,
    productDiscount: 0.95,
    boardingDiscount: 0.95,
  },
  {
    key: "PLATINUM",
    label: "白金会员",
    rechargeThreshold: 500000,
    renewThreshold: 500000,
    serviceDiscount: 0.88,
    productDiscount: 0.92,
    boardingDiscount: 0.92,
  },
  {
    key: "BLACK_GOLD",
    label: "黑金会员",
    rechargeThreshold: 1000000,
    renewThreshold: 1000000,
    serviceDiscount: 0.85,
    productDiscount: 0.9,
    boardingDiscount: 0.9,
  },
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readInt(value: unknown, fallback: number, min = 0): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? Math.round(n) : fallback;
}

function readRate(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : fallback;
}

// 已知 key 复用内置默认值（有效期等内部字段），未知 key 使用中性默认值
function defaultLevelFor(key: string): MemberLevel {
  const preset = LEVELS.find((level) => level.key === key);
  if (preset) return preset;
  return {
    key,
    label: key,
    rechargeThreshold: 0,
    renewThreshold: 0,
    serviceDiscount: 1,
    productDiscount: 1,
    boardingDiscount: 1,
  };
}

/**
 * 把 StoreSettings.memberLevelConfig（JSON 列表）解析为完整等级定义。
 * - 数量不限，按 rechargeThreshold 升序输出（评级不再依赖枚举顺序）
 * - 配置为空 / 全部非法时回退到内置默认五级
 * - 已落库的 memberLevel 取值不变，配置只影响展示文案、门槛与折扣率
 */
export function resolveLevels(raw: unknown): MemberLevel[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const resolved: MemberLevel[] = [];

  for (const value of list) {
    const item = asRecord(value);
    if (!item) continue;
    const key = typeof item.key === "string" ? item.key.trim() : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const fallback = defaultLevelFor(key);
    const label =
      typeof item.label === "string" && item.label.trim()
        ? item.label.trim()
        : fallback.label;
    const rechargeThreshold = readInt(
      item.rechargeThreshold,
      fallback.rechargeThreshold
    );

    resolved.push({
      ...fallback,
      key,
      label,
      rechargeThreshold,
      // 兼容早期仅配置门槛、未配置保级门槛的数据
      renewThreshold: readInt(item.renewThreshold, rechargeThreshold),
      serviceDiscount: readRate(item.serviceDiscount, fallback.serviceDiscount),
      productDiscount: readRate(item.productDiscount, fallback.productDiscount),
      boardingDiscount: readRate(item.boardingDiscount, fallback.boardingDiscount),
    });
  }

  if (resolved.length === 0) return LEVELS;
  const sorted = resolved.sort((a, b) => a.rechargeThreshold - b.rechargeThreshold);
  // 防御性归一化：配置（旧数据 / 绕过设置页写入）可能没有门槛为 0 的基础等级。
  // 若不处理，levelForRecharge 会把小额充值直接评到最高档。
  if (sorted[0].rechargeThreshold > 0) {
    sorted[0] = { ...sorted[0], rechargeThreshold: 0, renewThreshold: 0 };
  }
  return sorted;
}

// 输出纯可编辑配置（丢弃 maxDeductPerOrder / validMonths 等内部默认字段）
export function toLevelConfigs(levels: MemberLevel[] = LEVELS): MemberLevelConfig[] {
  return levels.map((level) => ({
    key: level.key,
    label: level.label,
    rechargeThreshold: level.rechargeThreshold,
    renewThreshold: level.renewThreshold,
    serviceDiscount: level.serviceDiscount,
    productDiscount: level.productDiscount,
    boardingDiscount: level.boardingDiscount,
  }));
}

// 基础等级 key（门槛最低的等级）：用于「充值未达标不升级」「退卡回落」等场景
export function baseLevelKey(levels: MemberLevel[] = LEVELS): string {
  return (levels[0] ?? LEVELS[0]).key;
}

export function getLevelByKey(
  key: string | null | undefined,
  levels: MemberLevel[] = LEVELS
): MemberLevel {
  const pool = levels.length > 0 ? levels : LEVELS;
  return pool.find((level) => level.key === key) ?? pool[0];
}

export function levelRank(
  key: string | null | undefined,
  levels: MemberLevel[] = LEVELS
): number {
  const index = levels.findIndex((level) => level.key === key);
  return index < 0 ? 0 : index;
}

// 取较高等级（同级返回 a）
export function maxLevelKey(
  a: string,
  b: string,
  levels: MemberLevel[] = LEVELS
): string {
  return levelRank(a, levels) >= levelRank(b, levels)
    ? getLevelByKey(a, levels).key
    : getLevelByKey(b, levels).key;
}

// 本次充值本金可开通的最高等级（只看本次金额，不看累计余额）
export function levelForRecharge(
  principalCents: number,
  levels: MemberLevel[] = LEVELS
): MemberLevel {
  const ordered = [...levels].sort(
    (a, b) => a.rechargeThreshold - b.rechargeThreshold
  );
  const base = ordered[0] ?? LEVELS[0];
  // 未达到最低配置门槛时回落到「零门槛基础等级」，而不是误评到最高档
  let current =
    principalCents >= base.rechargeThreshold
      ? base
      : { ...base, rechargeThreshold: 0, renewThreshold: 0 };
  for (const level of ordered) {
    if (principalCents >= level.rechargeThreshold) {
      current = level;
    }
  }
  return current;
}

// 距下一等级还差多少充值本金（分）
export function nextLevelInfo(
  levelKey: string,
  levels: MemberLevel[] = LEVELS
): {
  nextLevel: MemberLevel | null;
  distance: number;
} {
  const current = getLevelByKey(levelKey, levels);
  let next: MemberLevel | null = null;
  for (const level of levels) {
    if (level.rechargeThreshold <= current.rechargeThreshold) continue;
    if (!next || level.rechargeThreshold < next.rechargeThreshold) {
      next = level;
    }
  }
  if (!next) {
    return { nextLevel: null, distance: 0 };
  }
  return {
    nextLevel: next,
    // 等级由「单笔充值本金」判定：达到下一档门槛需要单笔充值满该门槛，
    // 不是补差额（差额口径会低估所需充值金额）。
    distance: next.rechargeThreshold,
  };
}

export function addMonths(date: Date, months: number): Date {
  // 先回到当月 1 号再加月，最后 clamp 到目标月最后一天，
  // 避免 1/31 + 1 月被 setMonth 溢出成 3/3 这类月末溢出问题。
  const day = date.getDate();
  const d = new Date(date.getTime());
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}

// ============ 权益状态判定 ============

export type BenefitStatus = "NOT_MEMBER" | "EXPIRED" | "SUSPENDED" | "ACTIVE";

export type BenefitRules = {
  // 余额为 0 时暂停会员权益（不降级）
  suspendBenefitOnZeroBalance: boolean;
  // 仅余额全额支付才享会员权益
  requireFullBalancePay: boolean;
};

export type BenefitMemberInput = {
  memberLevel: string;
  memberExpiresAt: Date | string | null;
  balanceCents: number;
};

export type BenefitOptions = {
  // 本单金额（分）；不传则不校验「全额支付」
  orderTotalCents?: number;
  rules?: Partial<BenefitRules>;
  // 等级配置（由 StoreSettings.memberLevelConfig 解析）
  levels?: MemberLevel[];
  now?: Date;
};

export type MemberBenefit = {
  status: BenefitStatus;
  reason: string | null;
  level: MemberLevel;
  serviceDiscount: number;
  productDiscount: number;
  boardingDiscount: number;
};

const DEFAULT_RULES: BenefitRules = {
  suspendBenefitOnZeroBalance: true,
  requireFullBalancePay: false,
};

function toDate(value: Date | string | null): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function benefitStatus(
  member: BenefitMemberInput,
  options: BenefitOptions = {}
): { status: BenefitStatus; reason: string | null } {
  const rules = { ...DEFAULT_RULES, ...options.rules };
  const now = options.now ?? new Date();
  const expiresAt = toDate(member.memberExpiresAt);

  if (!expiresAt) {
    // 基础等级没有到期日：正常展示，不输出「未开通会员」类文案
    return { status: "NOT_MEMBER", reason: null };
  }
  if (now.getTime() > expiresAt.getTime()) {
    return { status: "EXPIRED", reason: "会员已到期，余额仍可用" };
  }
  if (rules.suspendBenefitOnZeroBalance && member.balanceCents <= 0) {
    return { status: "SUSPENDED", reason: "余额不足，充值后立即恢复会员价" };
  }
  if (
    rules.requireFullBalancePay &&
    typeof options.orderTotalCents === "number" &&
    options.orderTotalCents > member.balanceCents
  ) {
    return { status: "SUSPENDED", reason: "余额不足以全额支付" };
  }
  return { status: "ACTIVE", reason: null };
}

// 结算 / 展示统一入口：仅 ACTIVE 返回折扣，其余状态折扣率为 1
export function resolveBenefit(
  member: BenefitMemberInput,
  options: BenefitOptions = {}
): MemberBenefit {
  const { status, reason } = benefitStatus(member, options);
  const levels = options.levels ?? LEVELS;
  const level = getLevelByKey(member.memberLevel, levels);
  if (status !== "ACTIVE") {
    return {
      status,
      reason,
      level,
      serviceDiscount: 1,
      productDiscount: 1,
      boardingDiscount: 1,
    };
  }
  return {
    status,
    reason,
    level,
    serviceDiscount: level.serviceDiscount,
    productDiscount: level.productDiscount,
    boardingDiscount: level.boardingDiscount,
  };
}
