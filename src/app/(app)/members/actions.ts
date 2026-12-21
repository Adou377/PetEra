// 会员模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/members.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  MemberListItem,
  MemberDetail,
  CreateMemberInput,
  UpdateMemberInput,
  MemberActionState,
  CreatePetInput,
  CreatePetResult,
  AddBalanceInput,
  AddBalanceResult,
  CardRefundPreviewResult,
  RefundCardInput,
  RefundCardResult,
  VaccineInput,
  DewormInput,
  RecordResult,
} from "@/lib/contract/members";

export type * from "@/lib/contract/members";

export const listMembers = createInvoke<MemberListItem[]>(Channel.memberList);

export async function getMemberDetail(memberId: string): Promise<MemberDetail> {
  return invoke<MemberDetail>(Channel.memberDetail, { memberId });
}

export const createMember = createInvoke<MemberActionState, CreateMemberInput>(
  Channel.memberCreate
);

export const updateMember = createInvoke<MemberActionState, UpdateMemberInput>(
  Channel.memberUpdate
);

export const createPet = createInvoke<CreatePetResult, CreatePetInput>(
  Channel.memberCreatePet
);

export const addBalanceAction = createInvoke<AddBalanceResult, AddBalanceInput>(
  Channel.memberAddBalance
);

// ============ 退卡（储值卡注销） ============

export async function previewRefundCard(memberId: string): Promise<CardRefundPreviewResult> {
  return invoke<CardRefundPreviewResult>(Channel.memberRefundPreview, { memberId });
}

export const refundCard = createInvoke<RefundCardResult, RefundCardInput>(
  Channel.memberRefundCard
);

// ============ P1-A：疫苗 / 驱虫记录 ============

export const addVaccine = createInvoke<RecordResult, VaccineInput>(
  Channel.memberAddVaccine
);

export const updateVaccine = createInvoke<RecordResult, VaccineInput>(
  Channel.memberUpdateVaccine
);

export const deleteVaccine = createInvoke<
  RecordResult,
  { petId: string; id: string }
>(Channel.memberDeleteVaccine);

export const addDeworm = createInvoke<RecordResult, DewormInput>(
  Channel.memberAddDeworm
);

export const updateDeworm = createInvoke<RecordResult, DewormInput>(
  Channel.memberUpdateDeworm
);

export const deleteDeworm = createInvoke<
  RecordResult,
  { petId: string; id: string }
>(Channel.memberDeleteDeworm);
