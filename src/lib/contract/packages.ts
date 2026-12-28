// 套餐模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type PackageItemView = {
  id: string;
  kind: "SERVICE" | "PRODUCT";
  name: string;
  quantity: number;
};

export type PackageTypeView = {
  id: string;
  kind: "COUNT" | "COMBO";
  name: string;
  price: number;
  validMonths: number;
  status: "ON_SALE" | "OFF_SALE";
  items: PackageItemView[];
  soldCount: number; // 已售张数
  redeemedCount: number; // 已核销总次数
  /** 总可核销次数（各卡各项目类型次数之和）—— 核销率的分母 */
  totalTimes: number;
  /** 核销率 0-100（分母是可核销次数，不是套餐张数，故恒 ≤ 100） */
  redemptionRate: number;
  createdAt: string;
};

export type CreatePackageTypeItem = {
  kind: "SERVICE" | "PRODUCT";
  refId: string;
  quantity: number;
};

export type CreatePackageTypeInput = {
  kind: "COUNT" | "COMBO";
  name: string;
  price: number;
  validMonths: number;
  items: CreatePackageTypeItem[];
};

export type PackageCreateResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export type PackageActionResult =
  | { ok: true }
  | { ok: false; error: string };

/** 单个套餐项目类型的次数账（权威口径） */
export type SoldPackageItemUsage = {
  kind: "SERVICE" | "PRODUCT";
  name: string;
  /** 该类型的总次数 */
  totalQuantity: number;
  /** 该类型的已核销次数 */
  usedQuantity: number;
  /** 该类型的剩余次数 */
  remainingQuantity: number;
};

export type SoldPackageView = {
  id: string;
  packageTypeName: string;
  kind: "COUNT" | "COMBO";
  memberName: string;
  memberPhone: string;
  purchasedAt: string;
  expiresAt: string;
  status: "ACTIVE" | "EXPIRED" | "USED_UP" | "CANCELLED";
  /** 汇总：各项目类型次数之和 */
  totalQuantity: number;
  /** 汇总：各项目类型已用之和 */
  usedQuantity: number;
  /** 汇总：各项目类型剩余之和 */
  remainingQuantity: number;
  /**
   * 分项目类型的次数明细。
   * COMBO 套餐下汇总值会失真（服务用满、洗护没用，汇总说「剩 2 次」但服务已 0 次），
   * 以本明细为准 —— 与结算时的核销限制口径完全一致。
   */
  items: SoldPackageItemUsage[];
};

export type RedemptionView = {
  id: string;
  packageName: string;
  memberName: string;
  itemKind: "SERVICE" | "PRODUCT" | null;
  quantity: number;
  orderNo: string | null;
  createdAt: string;
};

export type RedemptionListInput = {
  skip?: number;
  take?: number;
};

export type RedemptionListResult = {
  redemptions: RedemptionView[];
  total: number;
};

export type PackageFormService = {
  id: string;
  name: string;
  standardPrice: number;
};

export type PackageFormProduct = {
  id: string;
  name: string;
  retailPrice: number;
};

export type PackageFormData = {
  services: PackageFormService[];
  products: PackageFormProduct[];
};