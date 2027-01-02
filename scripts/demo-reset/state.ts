// 模拟过程中的共享可变状态与行收集器

export const rows: Record<string, Record<string, unknown>[]> = {};
export function add(table: string, row: Record<string, unknown>) {
  (rows[table] ??= []).push(row);
}
export function get<T = Record<string, unknown>[]>(table: string): T {
  return (rows[table] ?? []) as T;
}

// ---- 主数据目录（catalog.ts 填充）----
export type Svc = {
  id: string;
  name: string;
  price: number; // 元
  categoryId: string;
  commissionType: "PERCENT" | "FIXED";
  commissionRate: number | null;
  commissionFixed: number | null;
  durationMin: number;
  offSaleAfter: Date | null; // 该日期后停售（不再出现在新订单）
};
export type Sku = {
  id: string;
  productId: string;
  name: string;
  costPrice: number;
  retailPrice: number;
  stock: number; // 运行库存
  barcode: string;
};
export type Prod = {
  id: string;
  name: string;
  categoryId: string;
  brandId: string;
  supplierId: string;
  spec: string | null;
  costPrice: number;
  retailPrice: number;
  stock: number; // 运行库存（有 SKU 时无意义，恒 0）
  batchTracked: boolean;
  batches: { id: string; batchNo: string; quantity: number; productionDate: Date; expiryDate: Date }[];
  skus: Sku[];
  popularity: number;
};
export type PkgType = {
  id: string;
  kind: "COUNT" | "COMBO";
  name: string;
  price: number;
  validMonths: number;
  offSaleAfter: Date | null;
  items: { kind: "SERVICE" | "PRODUCT"; serviceId?: string; productId?: string; quantity: number }[];
};
export type Staff = {
  id: string;
  name: string;
  hireDate: Date;
  baseSalary: number;
  active: boolean;
  activeUntil: Date | null; // 离职日期（之前可接单）
};
export type Cage = { id: string; code: string; size: "SMALL" | "MEDIUM" | "LARGE" };

// ---- 会员运行状态（members.ts 填充）----
export type PetRow = {
  id: string;
  memberId: string;
  name: string;
  breed: string | null;
  isDog: boolean;
  weightKg: number;
};
export type MemberState = {
  id: string;
  name: string;
  phone: string;
  joinedAt: Date;
  principal: number; // 本金余额（分）
  gift: number; // 赠送金余额（分）
  level: string;
  memberExpiresAt: Date | null;
  lastRechargeAt: Date | null;
  accumulatedDiscountCents: number;
  pets: PetRow[];
  coupons: { couponId: string; thresholdCents: number; type: "FIXED_AMOUNT" | "DISCOUNT"; valueCents: number; issuedAt: Date; expiresAt: Date }[];
};
// 会员等级折扣（与 src/lib/member-level.ts 内置默认五级一致）
export const LEVELS: Record<string, { service: number; product: number; boarding: number }> = {
  NORMAL: { service: 1, product: 1, boarding: 1 },
  SILVER: { service: 0.95, product: 0.98, boarding: 0.98 },
  GOLD: { service: 0.9, product: 0.95, boarding: 0.95 },
  PLATINUM: { service: 0.88, product: 0.92, boarding: 0.92 },
  BLACK_GOLD: { service: 0.85, product: 0.9, boarding: 0.9 },
};

// ---- 已售套餐运行状态 ----
export type PkgState = {
  id: string;
  typeId: string;
  memberId: string;
  purchasedAt: Date;
  expiresAt: Date;
  remaining: Record<string, number>; // kind("SERVICE"/"PRODUCT") → 剩余次数（细分到 refId 由核销时校验）
  refIds: Record<string, string | undefined>; // kind → serviceId/productId
  status: "ACTIVE" | "EXPIRED" | "USED_UP" | "CANCELLED";
};
export const pkgStates: PkgState[] = [];

// ---- 库存运行状态 ----
export function totalStock(p: Prod): number {
  if (p.skus.length > 0) return p.skus.reduce((s, k) => s + k.stock, 0);
  return p.stock;
}
export function deductStock(p: Prod, skuId: string | null, qty: number): boolean {
  if (skuId) {
    const sku = p.skus.find((s) => s.id === skuId);
    if (!sku || sku.stock < qty) return false;
    sku.stock -= qty;
    return true;
  }
  if (p.skus.length > 0) {
    // 无规格名下单走第一个有货的规格
    const sku = p.skus.find((s) => s.stock >= qty);
    if (!sku) return false;
    sku.stock -= qty;
    return true;
  }
  if (p.stock < qty) return false;
  p.stock -= qty;
  // 批次先进先出扣减
  if (p.batchTracked) {
    let left = qty;
    for (const b of p.batches) {
      if (left <= 0) break;
      const take = Math.min(b.quantity, left);
      b.quantity -= take;
      left -= take;
    }
  }
  return true;
}
export function returnStock(p: Prod, skuId: string | null, qty: number) {
  if (skuId) {
    const sku = p.skus.find((s) => s.id === skuId);
    if (sku) sku.stock += qty;
    return;
  }
  if (p.skus.length > 0) {
    const sku = p.skus[0]!;
    sku.stock += qty;
    return;
  }
  p.stock += qty;
}

// ---- 月度统计（用于日志输出）----
export const monthRevenue = new Map<string, { revenue: number; orders: number }>();
export function recordMonthRevenue(d: Date, cents: number) {
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const m = monthRevenue.get(key) ?? { revenue: 0, orders: 0 };
  m.revenue += cents;
  m.orders += 1;
  monthRevenue.set(key, m);
}

export const catalog: {
  staffs: Staff[];
  services: Svc[];
  products: Prod[];
  pkgTypes: PkgType[];
  cages: Cage[];
} = { staffs: [], services: [], products: [], pkgTypes: [], cages: [] };

export const members: MemberState[] = [];
