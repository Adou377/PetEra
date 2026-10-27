// 服务模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type ServiceView = {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  standardPrice: number;
  durationMin: number | null;
  commissionType: "FIXED" | "PERCENT";
  commissionRate: number | null;
  commissionFixed: number | null;
  status: "ON_SALE" | "OFF_SALE";
};

export type ServiceCategoryView = {
  id: string;
  name: string;
  sortOrder: number;
};

export type CreateCategoryInput = {
  name: string;
};

export type CreateServiceInput = {
  categoryId: string;
  name: string;
  standardPrice: number;
  durationMin?: number | null;
  commissionType: "FIXED" | "PERCENT";
  commissionRate?: number | null;
  commissionFixed?: number | null;
};

export type UpdateServiceInput = {
  id: string;
  name: string;
  standardPrice: number;
  durationMin?: number | null;
  commissionType: "FIXED" | "PERCENT";
  commissionRate?: number | null;
  commissionFixed?: number | null;
};

export type ServiceCreateResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export type ServiceActionResult =
  | { ok: true }
  | { ok: false; error: string };