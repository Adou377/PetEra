// 收银台模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）
import type { OrderReceipt } from "./orders";
import type { MemberBenefitStatus } from "./members";

export type PosCatalogServiceItem = {
  id: string;
  name: string;
  standardPrice: number;
  durationMin: number | null;
};

export type PosCatalogServiceCategory = {
  id: string;
  name: string;
  services: PosCatalogServiceItem[];
};

export type PosProductSku = {
  id: string;
  name: string;
  retailPrice: number;
  stock: number;
};

export type PosCatalogProductItem = {
  id: string;
  name: string;
  brand: string | null;
  spec: string | null;
  retailPrice: number;
  stock: number;
  // P0-4：多规格（为空表示无规格商品）
  skus: PosProductSku[];
};

export type PosCatalogProductCategory = {
  id: string;
  name: string;
  products: PosCatalogProductItem[];
};

export type PosCatalogPackageItem = {
  id: string;
  kind: string;
  name: string;
  quantity: number;
};

export type PosCatalogPackageType = {
  id: string;
  kind: "COUNT" | "COMBO";
  name: string;
  price: number;
  validMonths: number;
  items: PosCatalogPackageItem[];
};

export type PosCatalog = {
  serviceCategories: PosCatalogServiceCategory[];
  productCategories: PosCatalogProductCategory[];
  packageTypes: PosCatalogPackageType[];
};

export type PosMember = {
  id: string;
  name: string;
  phone: string;
  // 已获得等级（落库）
  memberLevel: string;
  levelLabel: string;
  memberExpiresAt: string | null;
  // 权益状态由服务端判定，前端据此提示“可享折扣 / 去充值”
  benefitStatus: MemberBenefitStatus;
  benefitReason: string | null;
  balance: number;
  giftBalance: number;
  serviceDiscount: number;
  productDiscount: number;
  boardingDiscount: number;
};

export type PosPackage = {
  id: string;
  packageTypeId: string;
  name: string;
  kind: "COUNT" | "COMBO";
  expiresAt: string;
  items: {
    kind: "SERVICE" | "PRODUCT";
    name: string;
    quantity: number;
    remaining: number;
  }[];
};

export type SettleResult = {
  orderId: string;
  orderNo: string;
  totalCents: number;
  // P0-1：结算小票（同时已落库到 Order.receiptSnapshot）
  receipt: OrderReceipt;
};

export type SettleLineInput = {
  kind: "SERVICE" | "PRODUCT" | "BOARDING_FEE" | "PACKAGE_REDEMPTION" | "PACKAGE";
  refId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  discount: number;
  redeemKind?: "SERVICE" | "PRODUCT";
  // 手动折扣率（P0-T1）：存在时覆盖会员折扣，区间 (0,1]
  manualDiscount?: number;
  // P0-4：商品规格（kind=PRODUCT 且有规格时）
  skuId?: string;
};

// 收银台可选销售员（P0-3）
export type PosStaff = {
  id: string;
  name: string;
  role: "BOSS" | "STAFF";
};

export type SettlePaymentInput = {
  method: "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
  cents: number;
};

export type SettleOrderInput = {
  memberId?: string | null;
  lines: SettleLineInput[];
  payments?: SettlePaymentInput[];
  // 整单抹零（分，P0-T1）：折后合计中舍去的尾数，0 ≤ waiveCents ≤ 折后合计
  waiveCents?: number;
  // P1-D：优惠券码（可空）
  couponCode?: string;
  // P0-3：销售员（空则回退为当前登录人）
  staffId?: string | null;
};

// 收银台运行所需的门店偏好（所有登录员工可读，与 BOSS 专属的 settings:get 区分）
export type PosConfig = {
  // STAFF 是否可手动折扣/抹零（BOSS 恒为 true）
  allowManualDiscount: boolean;
};

export type SettlePendingInput = {
  orderId: string;
  payments?: SettlePaymentInput[];
  // P0-3：销售员（空则回退为当前登录人）
  staffId?: string | null;
};

export type SettleActionResult =
  | { ok: true; data: SettleResult }
  | { ok: false; error: string };

export type PendingOrderView = {
  id: string;
  orderNo: string;
  memberName: string | null;
  memberPhone: string | null;
  actualAmount: number;
  createdAt: string;
};

export type PendingOrderLine = {
  kind: "SERVICE" | "PRODUCT" | "PACKAGE_REDEMPTION";
  refId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  redeemKind?: "SERVICE" | "PRODUCT";
  stock?: number;
  // P0-4：商品规格
  skuId?: string;
  skuName?: string | null;
};

export type PendingOrderData = {
  orderNo: string;
  member: PosMember | null;
  items: PendingOrderLine[];
};

// ============ 挂单 / 取单（P0-T2） ============

export type HoldItemSnapshot = {
  kind: "SERVICE" | "PRODUCT" | "BOARDING_FEE" | "PACKAGE_REDEMPTION" | "PACKAGE";
  refId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  // 挂单时的会员折扣率（取单时按当前会员等级重算）
  discount: number;
  redeemKind?: "SERVICE" | "PRODUCT";
  // P0-4：商品规格（取单查询时按 SKU 回填库存）
  skuId?: string;
  // 规格名快照（取单后购物车展示用）
  skuName?: string | null;
  // 取单查询时回填的当前库存（展示/缺货标记用）
  stock?: number;
  // 手动折扣率快照（T1：取单结算时继续生效，覆盖会员折扣）
  manualDiscount?: number;
};

export type HoldOrderView = {
  id: string;
  holdNo: string;
  memberName: string | null;
  memberPhone: string | null;
  itemCount: number;
  // 折后合计（分；不含抹零）
  totalCents: number;
  waiveCents: number;
  createdAt: string;
};

export type HoldOrderData = {
  id: string;
  holdNo: string;
  items: HoldItemSnapshot[];
  waiveCents: number;
  member: PosMember | null;
  // 取单时库存不足的行序号（items 下标）
  outOfStockLines: number[];
};

export type HoldCreateInput = {
  items: HoldItemSnapshot[];
  waiveCents?: number;
  memberId?: string | null;
};

export type HoldActionResult =
  | { ok: true; data: { id: string; holdNo: string } }
  | { ok: false; error: string };