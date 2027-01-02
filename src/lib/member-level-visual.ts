// 会员等级视觉派生（暖金单轴 / 印记形态 / 族间插值）：纯函数、零依赖。
//
// 单一实现原则（docs/plans/会员中心UI落地spec.md §1.4）：
// - 金属族映射只在后端（listMembers / getMemberDetail）与设置页「实时预览」各派生一次；
// - 渲染层（LevelBadge / LevelBar / LevelDot / MemberCard）只消费 family / craft / mix，不得自行查配置或重算。
//
// 内部一律用 0-based 的「位置」p ∈ [0,4] 表示金属档位：
//   位置 p → 金属族 index = floor(p)（0=暖铜 … 4=黑金）→ family = index + 1
//   插值 mix = p - index（仅族内插值，末族恒为 0）

/** 等级视觉派生结果（渲染层只读） */
export type LevelVisualMeta = {
  /** 金属族 1..5（暖铜 / 暖银 / 香槟金 / 深金 / 黑金，同一暖金轴） */
  family: number;
  /** 印记形态 1..5（素面 / 底缘单线 / 缎面柔光 / 双层嵌框 / 石墨拉丝） */
  craft: number;
  /** 族间插值比例 0..1（仅等级总数 > 5 时非 0） */
  mix: number;
};

/** 输入：按充值门槛升序排好序的等级（只需 key 与 label） */
export type LevelConfigLike = {
  key: string;
  label: string;
};

/** 金属族中文名（设置页「颜色变化摘要」用） */
export const LEVEL_FAMILY_NAMES = [
  "暖铜",
  "暖银",
  "香槟金",
  "深金",
  "黑金",
] as const;

/** 金属族英文名（调试与日志用） */
export const LEVEL_FAMILY_LABELS = [
  "Warm Copper",
  "Warm Silver",
  "Champagne",
  "Deep Gold",
  "Black Gold",
] as const;

/** 金属族名（越界时回落到首族） */
export function levelFamilyName(family: number): string {
  const index = Math.min(4, Math.max(0, Math.round(family) - 1));
  return LEVEL_FAMILY_NAMES[index];
}

/**
 * 材质词 → 金属族（长词优先，收敛到同一暖金轴）。
 * 铜→1；银/白银→2；金/黄金/香槟金→3；白金/深金→4；黑金/曜黑/钻石/至尊/黑钻→5。
 * 「玫瑰金」「红金」不再收录，避免暖金轴跳到红/紫色系；「铂金」同样不收录
 * （落到「金」→族 3），避免给低等级安上比实际更贵的材质。
 * 内置默认五级名称（基础/白银/黄金/白金/黑金会员）仅作弱约束：恰好 5 档时按位次取族，
 * 其余档数下材质词只在 ±1 族邻域内生效，且不得造成高低倒挂。
 */
const MATERIAL_RULES: ReadonlyArray<{ word: string; family: number }> = [
  { word: "香槟金", family: 3 },
  { word: "黄金", family: 3 },
  { word: "深金", family: 4 },
  { word: "白金", family: 4 },
  { word: "黑金", family: 5 },
  { word: "黑钻", family: 5 },
  { word: "曜黑", family: 5 },
  { word: "钻石", family: 5 },
  { word: "至尊", family: 5 },
  { word: "银", family: 2 },
  { word: "金", family: 3 },
  { word: "铜", family: 1 },
];

/** 从等级名里提取材质词对应的族；无材质词返回 null */
function materialFamily(label: string): number | null {
  if (!label) return null;
  for (const rule of MATERIAL_RULES) {
    if (label.includes(rule.word)) return rule.family;
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** 位置数组是否非降序（用于材质词校正的倒挂保护） */
function isNonDescending(values: number[]): boolean {
  for (let i = 1; i < values.length; i++) {
    if (values[i] < values[i - 1]) return false;
  }
  return true;
}

/**
 * 派生等级视觉（金属族 / 工艺 / 插值）。
 *
 * 算法严格按 spec §1.4 顺序执行：
 * 1. 基础族派生（总数 ≤5 走整数槽位，≥6 走连续位置）；
 * 2. 材质词校正（仅 ±1 族邻域，且校正后全表仍非降序才采纳）；
 * 3. 严格递增投影（保证相邻两档不重复、首尾恒为暖铜 / 黑金）；
 * 4. 由投影结果得出 family / craft / mix。
 *
 * @param levels 按充值门槛升序排好序的等级数组
 * @returns key → 视觉派生结果
 */
export function resolveLevelVisuals(
  levels: LevelConfigLike[]
): Map<string, LevelVisualMeta> {
  const result = new Map<string, LevelVisualMeta>();
  const total = levels.length;
  if (total === 0) return result;

  // ---------- 1. 基础族派生（内部位置 p ∈ [0,4]） ----------
  const positions: number[] = new Array(total);
  for (let rank = 0; rank < total; rank++) {
    if (total <= 5) {
      const slot =
        total <= 1
          ? 0
          : rank === total - 1
            ? 4
            : Math.min(3, Math.floor((rank * 4) / (total - 1)));
      positions[rank] = slot;
    } else {
      positions[rank] = (rank * 4) / (total - 1);
    }
  }

  // ---------- 2. 材质词校正（保守：±1 族邻域 + 全表非降序） ----------
  for (let i = 0; i < total; i++) {
    const expected = materialFamily(levels[i].label);
    if (expected === null) continue;
    const derived = Math.min(4, Math.floor(positions[i])) + 1;
    if (Math.abs(expected - derived) > 1) continue;
    const candidate = positions.slice();
    candidate[i] = expected - 1;
    // 宁可名与材质不一致，也不出现「低等级比高等级更贵气」的倒挂
    if (isNonDescending(candidate)) positions[i] = candidate[i];
  }

  // ---------- 3. 严格递增投影 ----------
  if (total <= 5) {
    // 整数族，步距 ε=1
    for (let i = 0; i < total; i++) {
      positions[i] = clamp(positions[i], i, i + (5 - total));
    }
    for (let i = 1; i < total; i++) {
      positions[i] = Math.max(positions[i], positions[i - 1] + 1);
    }
    positions[total - 1] = 4;
    for (let i = total - 2; i >= 0; i--) {
      positions[i] = Math.min(positions[i], positions[i + 1] - 1);
    }
  } else {
    // 连续族，步距 ε = min(0.2, 4/(total-1))
    const eps = Math.min(0.2, 4 / (total - 1));
    for (let i = 1; i < total; i++) {
      positions[i] = Math.max(positions[i], positions[i - 1] + eps);
    }
    positions[total - 1] = 4;
    for (let i = total - 2; i >= 0; i--) {
      positions[i] = Math.min(positions[i], positions[i + 1] - eps);
    }
  }

  // ---------- 4. 输出 family / craft / mix ----------
  for (let i = 0; i < total; i++) {
    const position = clamp(positions[i], 0, 4);
    const index = Math.min(4, Math.floor(position));
    const family = index + 1;
    const mix = family === 5 ? 0 : position - index;
    result.set(levels[i].key, {
      family,
      craft: Math.min(5, family),
      mix: Math.round(mix * 10000) / 10000,
    });
  }
  return result;
}

/** 兜底视觉：等级 key 不在配置里时使用（保证渲染层永远拿得到合法值） */
export const FALLBACK_LEVEL_VISUAL: LevelVisualMeta = {
  family: 1,
  craft: 1,
  mix: 0,
};

/**
 * 比较两份等级视觉派生结果，产出「金属族变化」摘要（设置页保存后提示用）。
 * 只描述仍然存在的等级；新增/删除的等级由界面另行说明。
 */
export function describeLevelVisualChanges(
  before: Map<string, LevelVisualMeta>,
  after: Map<string, LevelVisualMeta>,
  labels: Map<string, string>
): string[] {
  const changes: string[] = [];
  for (const [key, next] of after) {
    const prev = before.get(key);
    if (!prev || prev.family === next.family) continue;
    const name = labels.get(key) ?? key;
    changes.push(`${name} ${levelFamilyName(prev.family)} → ${levelFamilyName(next.family)}`);
  }
  return changes;
}
