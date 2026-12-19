// 寄养模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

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

export type PreviewBoardingFeeInput = {
  boardingId: string;
  checkOutAt: string;
  discountCents: number;
  extraFeeCents: number;
};

export type PreviewBoardingFeeData = {
  days: number;
  totalCents: number;
  depositUsedCents: number;
  balanceRefundCents: number;
  payableCents: number;
  // P2：会员寄养折扣金额（分）
  memberDiscountCents: number;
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
};

export type CheckOutResultData = {
  orderId: string | null;
  totalCents: number;
  depositUsedCents: number;
  balanceRefundCents: number;
  refundYuan: number;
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