// 寄养模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/boarding.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  CageView,
  BoardingListInput,
  BoardingListResult,
  BoardingSummary,
  CreateCageInput,
  UpdateCageInput,
  CageActionResult,
  CheckInFormData,
  BoardingMember,
  CheckInBoardingInput,
  CheckInBoardingResult,
  CheckOutDataResult,
  PreviewBoardingFeeInput,
  PreviewBoardingFeeResult,
  RegisterBoardingCheckOutInput,
  RegisterBoardingCheckOutResult,
  WeeklyBoardingEntry,
} from "@/lib/contract/boarding";

export type * from "@/lib/contract/boarding";

export const getBoardingSummary = createInvoke<BoardingSummary>("boarding:summary");

export const listCages = createInvoke<CageView[]>("boarding:cages");

export const createCage = createInvoke<CageActionResult, CreateCageInput>(
  "boarding:createCage"
);

export const updateCage = createInvoke<CageActionResult, UpdateCageInput>(
  Channel.boardingUpdateCage
);

export async function updateCageStatus(
  cageId: string,
  status: "FREE" | "MAINTENANCE"
): Promise<CageActionResult> {
  return invoke<CageActionResult>("boarding:updateCageStatus", {
    cageId,
    status,
  });
}

export const getCheckInFormData = createInvoke<CheckInFormData>(
  "boarding:checkInFormData"
);

export async function searchBoardingMembers(
  query: string
): Promise<BoardingMember[]> {
  return invoke<BoardingMember[]>("boarding:searchMembers", { query });
}

export const checkInBoarding = createInvoke<
  CheckInBoardingResult,
  CheckInBoardingInput
>(Channel.boardingCheckIn);

export async function listBoardings(
  params: BoardingListInput = {}
): Promise<BoardingListResult> {
  return invoke<BoardingListResult>(Channel.boardingList, params);
}

export async function getCheckOutData(
  boardingId: string
): Promise<CheckOutDataResult> {
  return invoke<CheckOutDataResult>("boarding:checkOutData", { boardingId });
}

export const previewBoardingFee = createInvoke<
  PreviewBoardingFeeResult,
  PreviewBoardingFeeInput
>("boarding:previewFee");

// 两段式离店登记：关单 + 放笼位 + 生成 BOARDING 待结算单（结算统一走收银台）
export const registerBoardingCheckOut = createInvoke<
  RegisterBoardingCheckOutResult,
  RegisterBoardingCheckOutInput
>(Channel.boardingRegisterCheckOut);

export async function listWeeklyBoardings(
  rangeStart: Date,
  rangeEnd: Date
): Promise<WeeklyBoardingEntry[]> {
  return invoke<WeeklyBoardingEntry[]>(Channel.boardingCalendar, {
    rangeStart: rangeStart.toISOString(),
    rangeEnd: rangeEnd.toISOString(),
  });
}
