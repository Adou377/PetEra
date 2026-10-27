// 积分兑换模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type RedeemableProduct = {
  id: string;
  name: string;
  brand: string | null;
  spec: string | null;
  stock: number;
  pointsCost: number;
};

export type RedemptionRecord = {
  id: string;
  redemptionNo: string;
  memberName: string;
  productName: string;
  quantity: number;
  pointsCost: number;
  totalPoints: number;
  status: "PENDING" | "COMPLETED" | "CANCELLED";
  createdAt: string;
};

export type RedemptionCatalog = {
  products: RedeemableProduct[];
  redemptions: RedemptionRecord[];
};

export type RedeemMember = {
  id: string;
  name: string;
  phone: string;
  availablePoints: number;
};

export type RedeemProductInput = {
  memberId: string;
  productId: string;
  quantity: number;
};

export type RedeemProductResult =
  | { ok: true; data: { redemptionNo: string } }
  | { ok: false; error: string };