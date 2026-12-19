// 营销模块契约（P1-D）：优惠券模板 / 发券 / 领券 / 券列表

export type CouponTemplateView = {
  id: string;
  name: string;
  type: "FIXED_AMOUNT" | "DISCOUNT";
  threshold: number; // 满 X 元可用；0 无门槛
  value: number; // 满减：减额（元）；折扣：百分比 1-99
  totalCount: number; // 发行量；-1 不限量
  issuedCount: number;
  perMemberLimit: number;
  startAt: string;
  endAt: string;
  status: "ON_SALE" | "OFF_SALE";
  createdAt: string;
};

export type CreateCouponTemplateInput = {
  name: string;
  type: "FIXED_AMOUNT" | "DISCOUNT";
  threshold: number;
  value: number;
  totalCount: number;
  perMemberLimit: number;
  startAt: string; // ISO
  endAt: string; // ISO
};

export type ActionResult = { ok: true; id?: string } | { ok: false; error: string };

export type IssueCouponInput = {
  templateId: string;
  count: number; // 生成张数
  memberId?: string | null; // 归属会员（空=不绑定，会员可领券）
};

export type IssueCouponResult =
  | { ok: true; codes: string[]; issuedCount: number }
  | { ok: false; error: string };

export type ClaimCouponInput = {
  memberId: string;
  code: string;
};

export type CouponView = {
  id: string;
  code: string;
  templateName: string;
  type: "FIXED_AMOUNT" | "DISCOUNT";
  threshold: number;
  value: number;
  memberId: string | null;
  memberName: string | null;
  status: "AVAILABLE" | "USED" | "EXPIRED" | "CANCELLED";
  orderId: string | null;
  orderNo: string | null;
  issuedAt: string;
  usedAt: string | null;
  expiresAt: string;
};

export type ListCouponsInput = {
  templateId?: string;
  status?: string; // AVAILABLE / USED / EXPIRED / CANCELLED / ALL
  memberId?: string;
  // 券码 / 会员姓名 / 手机号
  keyword?: string;
  skip?: number;
  take?: number;
};

export type ListCouponsResult = { coupons: CouponView[]; total: number };

// P1-D：收银台券预校验（不落库，仅试算）
export type PreviewCouponInput = {
  code: string;
  memberId?: string | null;
  orderAmountCents: number; // 订单折前原价（分）
};

export type PreviewCouponResult =
  | {
      ok: true;
      code: string;
      name: string;
      type: "FIXED_AMOUNT" | "DISCOUNT";
      benefitCents: number;
      couponOnlyCents: number; // 原价 − 券优惠（分）
      thresholdCents: number;
      expiresAt: string;
    }
  | { ok: false; error: string };