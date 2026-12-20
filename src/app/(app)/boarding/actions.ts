// 寄养模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/boarding.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  CageView,
  BoardingListInput,
  BoardingListResult,
  BoardingSummary,
  CreateCageInput,
  CageActionResult,
  CheckInFormData,
  BoardingMember,
  CheckInBoardingInput,
  CheckInBoardingResult,
  CheckOutDataResult,
  PreviewBoardingFeeInput,
  PreviewBoardingFeeResult,
  CheckOutBoardingInput,
  CheckOutBoardingResult,
  WeeklyBoardingEntry,
} from "@/lib/contract/boarding";

export type {
  CageView,
  BoardingView,
  BoardingListInput,
  BoardingListResult,
  BoardingSummary,
  CreateCageInput,
  CageActionResult,
  CheckInPresetAppointment,
  CheckInFormData,
  BoardingMember,
  CheckInBoardingInput,
  CheckInBoardingResult,
  CheckOutDataResult,
  PreviewBoardingFeeInput,
  PreviewBoardingFeeResult,
  CheckOutBoardingInput,
  CheckOutBoardingResult,
  BoardingExtraLineInput,
  WeeklyBoardingEntry,
} from "@/lib/contract/boarding";

export async function getBoardingSummary(): Promise<BoardingSummary> {
  return invoke<BoardingSummary>("boarding:summary");
}

export async function listCages(): Promise<CageView[]> {
  return invoke<CageView[]>("boarding:cages");
}

export async function createCage(input: CreateCageInput): Promise<CageActionResult> {
  return invoke<CageActionResult>("boarding:createCage", input);
}

export async function updateCageStatus(
  cageId: string,
  status: "FREE" | "CLEANING" | "MAINTENANCE"
): Promise<CageActionResult> {
  return invoke<CageActionResult>("boarding:updateCageStatus", {
    cageId,
    status,
  });
}

export async function getCheckInFormData(): Promise<CheckInFormData> {
  return invoke<CheckInFormData>("boarding:checkInFormData");
}

export async function searchBoardingMembers(
  query: string
): Promise<BoardingMember[]> {
  return invoke<BoardingMember[]>("boarding:searchMembers", { query });
}

export async function checkInBoarding(
  input: CheckInBoardingInput
): Promise<CheckInBoardingResult> {
  return invoke<CheckInBoardingResult>(Channel.boardingCheckIn, input);
}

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

export async function previewBoardingFee(
  input: PreviewBoardingFeeInput
): Promise<PreviewBoardingFeeResult> {
  return invoke<PreviewBoardingFeeResult>("boarding:previewFee", input);
}

export async function checkOutBoarding(
  input: CheckOutBoardingInput
): Promise<CheckOutBoardingResult> {
  return invoke<CheckOutBoardingResult>(Channel.boardingCheckOut, input);
}

export async function listWeeklyBoardings(
  rangeStart: Date,
  rangeEnd: Date
): Promise<WeeklyBoardingEntry[]> {
  return invoke<WeeklyBoardingEntry[]>(Channel.boardingCalendar, {
    rangeStart: rangeStart.toISOString(),
    rangeEnd: rangeEnd.toISOString(),
  });
}