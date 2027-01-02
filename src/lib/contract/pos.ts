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
  /** 名下宠物名（用于搜索命中与候选列表展示） */
  petNames: string[];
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
  // 直接指定最终单价（分）：存在时覆盖折扣计算
  finalPriceCents?: number;
  // 服务项销售员（员工名册；空 = 老板）
  staffId?: string | null;
  // P0-4：商品规格（kind=PRODUCT 且有规格时）
  skuId?: string;
  // 规格名快照（挂单时写入，取单展示用）
  skuName?: string | null;
};

// 收银台可选销售员（员工名册）
export type PosStaff = {
  id: string;
  name: string;
  position: string | null;
};

export type SettlePaymentInput = {
  method: "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
  cents: number;
};

// 寄养离店草稿（收银台在住寄养加入清单，结算时才正式离店）：可多条 = 多只同单结算
export type BoardingDraftInput = {
  boardingId: string;
  actualCheckOutAt: string;
  discountCents: number;
  extraFeeCents: number;
};

export type SettleOrderInput = {
  memberId?: string | null;
  lines: SettleLineInput[];
  payments?: SettlePaymentInput[];
  // 整单抹零（分，P0-T1）：折后合计中舍去的尾数，0 ≤ waiveCents ≤ 折后合计
  waiveCents?: number;
  // P1-D：优惠券码（可空）
  couponCode?: string;
  // 结算已有 PENDING 订单（挂单 / 预约签到 / 预登记寄养单）
  orderId?: string;
  // 寄养草稿：结算时校验仍在住、服务端计费并同事务关单放笼位
  boardingDrafts?: BoardingDraftInput[];
};

// 会员名下在住寄养（收银台在住寄养卡片用）
export type MemberCheckedInBoarding = {
  boardingId: string;
  boardingNo: string;
  petName: string;
  cageCode: string;
  checkInAt: string;
  expectedCheckOutAt: string;
  dailyRateCents: number;
  depositCents: number;
};

export type SettleActionResult =
  | { ok: true; data: SettleResult }
  | { ok: false; error: string };

// 待结算订单来源：挂单 / 预约签到 / 寄养离店登记
export type PendingOrderSource = "HOLD" | "APPOINTMENT" | "BOARDING";

// 寄养来源待结算单的附带信息（列表与取单卡片共用）
export type BoardingPendingInfo = {
  boardingId: string;
  boardingNo: string;
  petName: string;
  cageCode: string;
  checkInAt: string;
  checkOutAt: string;
  days: number;
  depositCents: number;
};

export type PendingOrderView = {
  id: string;
  orderNo: string;
  memberName: string | null;
  memberPhone: string | null;
  itemCount: number;
  // 当前明细合计（元，折前）
  totalAmount: number;
  source: PendingOrderSource;
  createdAt: string;
  // 寄养来源单的附带信息（source=BOARDING 时存在）
  boardingInfo?: BoardingPendingInfo;
};

export type PendingOrderLine = {
  kind: "SERVICE" | "PRODUCT" | "BOARDING_FEE" | "PACKAGE_REDEMPTION" | "PACKAGE";
  refId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  redeemKind?: "SERVICE" | "PRODUCT";
  stock?: number;
  // 服务项销售员（员工名册；空 = 老板）
  staffId?: string | null;
  // P0-4：商品规格
  skuId?: string;
  skuName?: string | null;
};

export type PendingOrderData = {
  orderId: string;
  orderNo: string;
  source: PendingOrderSource;
  member: PosMember | null;
  items: PendingOrderLine[];
  // 载入时库存不足的行序号（items 下标）
  outOfStockLines: number[];
  // 寄养来源单的附带信息（source=BOARDING 时存在）
  boardingInfo?: BoardingPendingInfo;
};

// 挂单 = 创建 PENDING Order（不扣库存、不收款）
export type PendingCreateInput = {
  items: SettleLineInput[];
  memberId?: string | null;
  // 寄养草稿：挂单时同步登记离店（服务端关单+放笼位+计费），Boarding.orderId 挂到该挂单
  boardingDrafts?: {
    boardingId: string;
    actualCheckOutAt: string;
    discountCents?: number;
    extraFeeCents?: number;
  }[];
};

export type PendingActionResult =
  | { ok: true; data: { id: string; orderNo: string } }
  | { ok: false; error: string };
