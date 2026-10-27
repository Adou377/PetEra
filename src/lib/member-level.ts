// 会员等级实时计算（设计文档 §2.2/§2.3）
// 等级为成长值的派生值，实时计算，不落库存储

export type MemberLevel = {
  key: "NORMAL" | "SILVER" | "GOLD" | "DIAMOND";
  label: string;
  threshold: number; // 所需成长值
  serviceDiscount: number; // 服务折扣率（0.95 = 9.5折）
  productDiscount: number; // 商品折扣率
};

export const LEVELS: MemberLevel[] = [
  {
    key: "NORMAL",
    label: "普通会员",
    threshold: 0,
    serviceDiscount: 1,
    productDiscount: 1,
  },
  {
    key: "SILVER",
    label: "银卡会员",
    threshold: 500,
    serviceDiscount: 0.95,
    productDiscount: 0.98,
  },
  {
    key: "GOLD",
    label: "金卡会员",
    threshold: 2000,
    serviceDiscount: 0.9,
    productDiscount: 0.95,
  },
  {
    key: "DIAMOND",
    label: "钻石会员",
    threshold: 5000,
    serviceDiscount: 0.85,
    productDiscount: 0.9,
  },
];

export function deriveLevel(growthValue: number): MemberLevel {
  let current = LEVELS[0];
  for (const level of LEVELS) {
    if (growthValue >= level.threshold) {
      current = level;
    }
  }
  return current;
}

// 距下一等级差值
export function pointsToNextLevel(growthValue: number): {
  nextLevel: MemberLevel | null;
  distance: number;
} {
  const current = deriveLevel(growthValue);
  const next = LEVELS.find((level) => level.threshold > current.threshold);
  if (!next) {
    return { nextLevel: null, distance: 0 };
  }
  return { nextLevel: next, distance: next.threshold - growthValue };
}
