// 会员模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型

export type MemberListItem = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  remark: string | null;
  growthValue: number;
  balance: number;
  level: string;
  levelLabel: string;
  petCount: number;
  availablePoints: number;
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

export type PointsBatchDetail = {
  id: string;
  totalPoints: number;
  remainingPoints: number;
  expiresAt: Date;
  createdAt: Date;
};

export type GrowthLogDetail = {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  source: string;
  sourceId: string | null;
  remark: string | null;
  createdAt: Date;
};

export type PointsLogDetail = {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  batchId: string | null;
  remark: string | null;
  createdAt: Date;
};

export type MemberDetail = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  birthday: Date | null;
  gender: string | null;
  remark: string | null;
  growthValue: number;
  balance: number;
  createdAt: Date;
  pets: PetDetail[];
  pointsBatches: PointsBatchDetail[];
  growthLogs: GrowthLogDetail[];
  pointsLogs: PointsLogDetail[];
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
  memberId: string;
  amountCents: number;
  remark?: string;
};

export type AddBalanceResult =
  | { ok: true; newBalance: number; newGrowth: number }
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