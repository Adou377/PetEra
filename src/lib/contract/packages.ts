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
  soldCount: number; // 已售数量
  redeemedCount: number; // 已核销总次数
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

export type SoldPackageView = {
  id: string;
  packageTypeName: string;
  kind: "COUNT" | "COMBO";
  memberName: string;
  memberPhone: string;
  purchasedAt: string;
  expiresAt: string;
  status: "ACTIVE" | "EXPIRED" | "USED_UP" | "CANCELLED";
  totalQuantity: number;
  usedQuantity: number;
  remainingQuantity: number;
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