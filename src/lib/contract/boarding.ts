// 寄养模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）
import type { OrderReceipt } from "./orders";

export type CageSize = "LARGE" | "MEDIUM" | "SMALL";

export type CageStatus = "FREE" | "OCCUPIED" | "CLEANING" | "MAINTENANCE";

export type CageView = {
  id: string;
  code: string;
  size: CageSize;
  status: CageStatus;
  occupant: { memberName: string; petName: string; boardingId: string } | null;
};

export type BoardingStatus = "CHECKED_IN" | "CHECKED_OUT";

export type BoardingView = {
  id: string;
  boardingNo: string;
  status: BoardingStatus;
  memberName: string;
  memberPhone: string;
  petName: string;
  cageCode: string;
  checkInAt: string;
  expectedCheckOutAt: string;
  actualCheckOutAt: string | null;
  dailyRate: number;
  deposit: number;
  totalFee: number | null;
  discountAmount: number;
  extraFee: number;
  orderId: string | null;
  orderNo: string | null;
  appointmentId: string | null;
};

export type BoardingListInput = {
  skip?: number;
  take?: number;
};

export type BoardingListResult = {
  boardings: BoardingView[];
  total: number;
};

export type BoardingSummary = {
  totalCages: number;
  freeCages: number;
  occupiedCages: number;
  cleaningCages: number;
  currentCheckedIn: number;
  occupancyRate: number; // 0-100
};

export type CreateCageInput = {
  code: string;
  size: CageSize;
};

export type CageActionResult =
  | { ok: true }
  | { ok: false; error: string };

export type CheckInPresetAppointment = {
  id: string;
  memberId: string;
  memberName: string;
  petId: string | null;
  petName: string | null;
  cageId: string | null;
  cageCode: string | null;
  startAt: string;
  note: string | null;
};

export type BoardingCage = {
  id: string;
  code: string;
  size: CageSize;
};

export type BoardingStaff = {
  id: string;
  name: string;
};

export type CheckInFormData = {
  cages: BoardingCage[];
  staff: BoardingStaff[];
  boardingAppointments: CheckInPresetAppointment[];
  defaultDepositCents: number;
};

export type BoardingMember = {
  id: string;
  name: string;
  phone: string;
  pets: { id: string; name: string; breed: string | null }[];
};

export type CheckInBoardingInput = {
  memberId: string;
  petId: string;
  cageId: string;
  // 指派员工（员工名册，可空）
  staffId?: string | null;
  appointmentId?: string | null;
  checkInAt: string;
  expectedCheckOutAt: string;
  dailyRateCents: number;
  depositCents: number;
  feedingNotes?: string | null;
  emergencyContact?: string | null;
};

export type CheckInBoardingResult =
  | { ok: true; boardingId: string }
  | { ok: false; error: string };

export type CheckOutData = {
  boardingId: string;
  boardingNo: string;
  memberId: string;
  memberName: string;
  memberBalanceCents: number;
  petName: string;
  cageCode: string;
  checkInAt: string;
  dailyRate: number;
  deposit: number;
};

export type CheckOutDataResult =
  | { ok: true; data: CheckOutData }
  | { ok: false; error: string };

// 附加消费行类型（与收银台一致）：服务 / 商品 / 套餐购买 / 套餐核销
export type BoardingExtraKind =
  | "SERVICE"
  | "PRODUCT"
  | "PACKAGE"
  | "PACKAGE_REDEMPTION";

// 离店合并结算的附加消费行：由后端按 refId 取价，前端只传引用与数量
export type BoardingExtraLineInput = {
  kind: BoardingExtraKind;
  // serviceId / productId / packageTypeId（PACKAGE）/ 已售套餐 packageId（PACKAGE_REDEMPTION）
  refId: string;
  quantity: number;
  // 商品规格（kind=PRODUCT 且有规格时）
  skuId?: string;
  // 套餐核销时被核销的套餐内项目类型（kind=PACKAGE_REDEMPTION 时必填）
  redeemKind?: "SERVICE" | "PRODUCT";
  // 服务类附加项的销售员（员工名册 id；null / 不传 = 老板，不参与提成）
  staffId?: string | null;
};

// 预览返回的附加消费行（含会员折后价，供确认前展示）
export type PreviewBoardingExtraLine = {
  kind: BoardingExtraKind;
  refId: string;
  name: string;
  skuId?: string;
  skuName?: string | null;
  redeemKind?: "SERVICE" | "PRODUCT";
  quantity: number;
  unitPriceCents: number; // 标准单价
  unitCents: number; // 会员折后单价
  subtotalCents: number; // 折后小计
  memberDiscountCents: number;
  // 服务类附加项的销售员（员工名册 id；null = 老板）
  staffId?: string | null;
};

export type PreviewBoardingFeeInput = {
  boardingId: string;
  checkOutAt: string;
  discountCents: number;
  extraFeeCents: number;
  extraLines?: BoardingExtraLineInput[];
};

export type PreviewBoardingFeeData = {
  days: number;
  // 寄养部分
  boardingStandardCents: number;
  boardingTotalCents: number;
  boardingMemberDiscountCents: number;
  // 附加消费（洗护 / 美容 / 商品）
  extraLines: PreviewBoardingExtraLine[];
  extraTotalCents: number;
  extraMemberDiscountCents: number;
  // 整单合计（寄养 + 附加，均已计会员折扣）
  totalCents: number;
  memberDiscountCents: number;
  // 押金抵充 / 押金多退（退回会员余额）/ 需补付
  depositUsedCents: number;
  balanceRefundCents: number;
  payableCents: number;
};

export type PreviewBoardingFeeResult =
  | { ok: true; data: PreviewBoardingFeeData }
  | { ok: false; error: string };

export type CheckOutBoardingInput = {
  boardingId: string;
  actualCheckOutAt: string;
  discountCents: number;
  extraFeeCents: number;
  cashMethod: "WECHAT" | "ALIPAY" | "CASH" | "BALANCE";
  // 附加消费（洗护 / 美容 / 商品）：与寄养费合并为同一张订单、同一次结算、一张小票
  extraLines?: BoardingExtraLineInput[];
};

export type CheckOutResultData = {
  orderId: string | null;
  orderNo: string | null;
  // 整单实收（寄养 + 附加消费，含押金抵充与补付）
  totalCents: number;
  // 其中寄养部分（含会员寄养折扣）
  boardingTotalCents: number;
  depositUsedCents: number;
  balanceRefundCents: number;
  refundYuan: number;
  // 本次结算生成的电子小票快照（无订单时为 null）
  receipt: OrderReceipt | null;
};

export type CheckOutBoardingResult =
  | { ok: true; data: CheckOutResultData }
  | { ok: false; error: string };

export type WeeklyCage = {
  id: string;
  code: string;
  size: CageSize;
};

export type WeeklyBoardingSpan = {
  boardingId: string;
  memberName: string;
  petName: string;
  startAt: string;
  endAt: string;
  status: BoardingStatus;
};

export type WeeklyBoardingEntry = {
  cage: WeeklyCage;
  spans: WeeklyBoardingSpan[];
};

export type WeeklyRangeInput = {
  rangeStart: string;
  rangeEnd: string;
};