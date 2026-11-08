// 会员模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/members.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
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
  CardRefundPreview,
  CardRefundPreviewResult,
  RefundCardInput,
  RefundCardResult,
  VaccineInput,
  DewormInput,
  RecordResult,
} from "@/lib/contract/members";

export type {
  MemberListItem,
  MemberDetail,
  CreateMemberInput,
  UpdateMemberInput,
  MemberActionState,
  CreatePetInput,
  CreatePetResult,
  AddBalanceInput,
  AddBalanceResult,
  CardRefundPreview,
  CardRefundPreviewResult,
  RefundCardInput,
  RefundCardResult,
  VaccineInput,
  DewormInput,
  RecordResult,
} from "@/lib/contract/members";

export async function listMembers(): Promise<MemberListItem[]> {
  return invoke<MemberListItem[]>(Channel.memberList);
}

export async function getMemberDetail(memberId: string): Promise<MemberDetail> {
  return invoke<MemberDetail>(Channel.memberDetail, { memberId });
}

export async function createMember(input: CreateMemberInput): Promise<MemberActionState> {
  return invoke<MemberActionState>(Channel.memberCreate, input);
}

export async function updateMember(input: UpdateMemberInput): Promise<MemberActionState> {
  return invoke<MemberActionState>(Channel.memberUpdate, input);
}

export async function createPet(input: CreatePetInput): Promise<CreatePetResult> {
  return invoke<CreatePetResult>(Channel.memberCreatePet, input);
}

export async function addBalanceAction(input: AddBalanceInput): Promise<AddBalanceResult> {
  return invoke<AddBalanceResult>(Channel.memberAddBalance, input);
}

// ============ 退卡（储值卡注销） ============

export async function previewRefundCard(memberId: string): Promise<CardRefundPreviewResult> {
  return invoke<CardRefundPreviewResult>(Channel.memberRefundPreview, { memberId });
}

export async function refundCard(input: RefundCardInput): Promise<RefundCardResult> {
  return invoke<RefundCardResult>(Channel.memberRefundCard, input);
}

// ============ P1-A：疫苗 / 驱虫记录 ============

export async function addVaccine(input: VaccineInput): Promise<RecordResult> {
  return invoke<RecordResult>(Channel.memberAddVaccine, input);
}

export async function updateVaccine(input: VaccineInput): Promise<RecordResult> {
  return invoke<RecordResult>(Channel.memberUpdateVaccine, input);
}

export async function deleteVaccine(input: { petId: string; id: string }): Promise<RecordResult> {
  return invoke<RecordResult>(Channel.memberDeleteVaccine, input);
}

export async function addDeworm(input: DewormInput): Promise<RecordResult> {
  return invoke<RecordResult>(Channel.memberAddDeworm, input);
}

export async function updateDeworm(input: DewormInput): Promise<RecordResult> {
  return invoke<RecordResult>(Channel.memberUpdateDeworm, input);
}

export async function deleteDeworm(input: { petId: string; id: string }): Promise<RecordResult> {
  return invoke<RecordResult>(Channel.memberDeleteDeworm, input);
}