// 会员模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型

// 权益状态（储值即会员）：由服务端按到期日 / 余额实时判定
export type MemberBenefitStatus = "NOT_MEMBER" | "EXPIRED" | "SUSPENDED" | "ACTIVE";

export type MemberListItem = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  remark: string | null;
  // 已获得等级（落库）
  memberLevel: string;
  levelLabel: string;
  // 等级视觉（后端按门店等级配置派生一次；渲染层只消费，不重算）
  /** 等级序号，0-based（按充值门槛升序） */
  levelRank: number;
  /** 等级总数 */
  levelTotal: number;
  /** 金属族 1..5 */
  levelFamily: number;
  /** 印记形态 1..5 */
  levelCraft: number;
  /** 族间插值比例 0..1（仅等级总数 > 5 时非 0） */
  levelMix: number;
  // 权益到期时间（ISO）；null = 未开通 / 已注销
  memberExpiresAt: string | null;
  benefitStatus: MemberBenefitStatus;
  benefitReason: string | null;
  // 总余额（元）
  balance: number;
  // 赠送金（元）
  giftBalance: number;
  // 累计已享会员折扣（元）
  accumulatedDiscount: number;
  petCount: number;
  // 宠物名称列表（列表页展示 + 按宠物名搜索）
  petNames: string[];
  createdAt: string;
};

export type VaccinesDetail = {
  id: string;
  name: string;
  vaccineDate: Date;
  nextDueDate: Date | null;
  vetName: string | null;
  notes: string | null;
};

export type DewormDetail = {
  id: string;
  name: string;
  dewormDate: Date;
  nextDueDate: Date | null;
  vetName: string | null;
  notes: string | null;
};

export type PetDetail = {
  id: string;
  name: string;
  breed: string | null;
  gender: string | null;
  birthday: Date | null;
  weight: number | null;
  isNeutered: boolean;
  allergies: string | null;
  notes: string | null;
  vaccines: VaccinesDetail[];
  // P1-A：驱虫记录
  dewormRecords: DewormDetail[];
};

export type BalanceLogDetail = {
  id: string;
  type: string;
  amount: number;
  giftAmount: number;
  balanceAfter: number;
  orderId: string | null;
  remark: string | null;
  createdAt: Date;
};

// 会员持券（会员详情资产 Tab 展示）
export type MemberCouponDetail = {
  id: string;
  code: string;
  templateName: string;
  type: "FIXED_AMOUNT" | "DISCOUNT";
  threshold: number;
  value: number;
  status: "AVAILABLE" | "USED" | "EXPIRED" | "CANCELLED";
  expiresAt: Date;
  usedAt: Date | null;
};

// 会员等级展示信息（读取门店等级配置后返回，前端不再硬编码）
export type MemberLevelView = {
  key: string;
  label: string;
  // 充值门槛（分）
  rechargeThreshold: number;
  // 保级门槛（分）
  renewThreshold: number;
  serviceDiscount: number;
  productDiscount: number;
  boardingDiscount: number;
};

export type MemberDetail = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  birthday: Date | null;
  gender: string | null;
  remark: string | null;
  memberLevel: string;
  levelLabel: string;
  // 等级视觉（后端按门店等级配置派生一次；渲染层只消费，不重算）
  /** 等级序号，0-based（按充值门槛升序） */
  levelRank: number;
  /** 等级总数 */
  levelTotal: number;
  /** 金属族 1..5 */
  levelFamily: number;
  /** 印记形态 1..5 */
  levelCraft: number;
  /** 族间插值比例 0..1（仅等级总数 > 5 时非 0） */
  levelMix: number;
  // 当前等级配置 + 下一等级（用于资产页展示升级/保级提示）
  level: MemberLevelView;
  nextLevel: MemberLevelView | null;
  renewRequireLevelThreshold: boolean;
  memberExpiresAt: Date | null;
  lastRechargeAt: Date | null;
  benefitStatus: MemberBenefitStatus;
  benefitReason: string | null;
  balance: number;
  giftBalance: number;
  accumulatedDiscount: number;
  createdAt: Date;
  pets: PetDetail[];
  balanceLogs: BalanceLogDetail[];
  // 优惠券（可用 / 已用 / 已过期 / 已作废）
  coupons: MemberCouponDetail[];
};

export type CreateMemberInput = {
  name: string;
  phone: string;
  wechat?: string | null;
  birthday?: string | null;
  gender?: "MALE" | "FEMALE" | null;
  remark?: string | null;
};

export type UpdateMemberInput = CreateMemberInput & { memberId: string };

export type MemberActionState = {
  error?: string;
  fieldErrors?: Record<string, string[]>;
  memberId?: string;
};

export type CreatePetInput = {
  memberId: string;
  name: string;
  breed?: string | null;
  gender?: "MALE" | "FEMALE" | "UNKNOWN";
  birthday?: string | null;
  weight?: string | null;
  isNeutered?: boolean;
  allergies?: string | null;
  notes?: string | null;
};

export type CreatePetResult = { error?: string; petId?: string };

export type AddBalanceInput = {
  // 充值本金（分）
  memberId: string;
  amountCents: number;
  // 本次赠送金（分）
  giftCents?: number;
  remark?: string;
};

export type AddBalanceResult =
  | {
      ok: true;
      // 变动后总余额（分）
      newBalance: number;
      // 变动后赠送金（分）
      giftBalance: number;
      memberLevel: string;
      levelLabel: string;
      memberExpiresAt: string | null;
      benefitStatus: MemberBenefitStatus;
      levelChanged: boolean;
      previousLevel: string;
      previousLevelLabel: string;
    }
  | { ok: false; error: string };

// ============ 退卡 ============

export type CardRefundBreakdown = {
  balanceCents: number;
  giftBalanceCents: number;
  principalCents: number;
  baseCents: number;
  giftDeductedCents: number;
  discountDeductedCents: number;
  feeDeductedCents: number;
  refundCents: number;
};

export type CardRefundPreview = CardRefundBreakdown & {
  memberId: string;
  memberName: string;
  memberLevel: string;
  levelLabel: string;
  accumulatedDiscountCents: number;
  memberExpiresAt: string | null;
  refundPrincipalOnly: boolean;
  refundDeductUsedDiscount: boolean;
  refundFeeRate: number;
};

export type CardRefundPreviewResult =
  | { ok: true; data: CardRefundPreview }
  | { ok: false; error: string };

export type RefundCardInput = {
  memberId: string;
  refundMethod: "CASH" | "WECHAT" | "ALIPAY";
  remark?: string;
};

export type RefundCardResult =
  | { ok: true; refundCents: number; breakdown: CardRefundBreakdown }
  | { ok: false; error: string };

// ============ P1-A：疫苗 / 驱虫记录 ============

// 疫苗/驱虫写入入参（vaccineDate/dewormDate 为 ISO 日期字符串；更新时 id 必填）
export type VaccineInput = {
  petId: string;
  id?: string;
  name: string;
  vaccineDate: string;
  nextDueDate?: string | null;
  vetName?: string | null;
  notes?: string | null;
};

export type DewormInput = {
  petId: string;
  id?: string;
  name: string;
  dewormDate: string;
  nextDueDate?: string | null;
  vetName?: string | null;
  notes?: string | null;
};

export type RecordResult = { error?: string; id?: string };