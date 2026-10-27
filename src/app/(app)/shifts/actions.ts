"use client";

// 交班/日结 IPC wrappers（P0-T3）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  ShiftSummary,
  ShiftDetail,
  ShiftListParams,
  ShiftListResult,
  OpenShiftInput,
  CloseShiftInput,
  ShiftActionResult,
} from "@/lib/contract/shift";

export type {
  ShiftSummary,
  ShiftDetail,
  ShiftListParams,
  ShiftListResult,
  ShiftActionResult,
};

// 当前员工进行中的班次（无则 null）
export async function currentShift(): Promise<ShiftSummary | null> {
  return invoke<ShiftSummary | null>(Channel.shiftCurrent);
}

export async function openShift(
  input: OpenShiftInput
): Promise<ShiftActionResult> {
  return invoke<ShiftActionResult>(Channel.shiftOpen, input);
}

export async function closeShift(
  input: CloseShiftInput
): Promise<ShiftActionResult> {
  return invoke<ShiftActionResult>(Channel.shiftClose, input);
}

export async function listShifts(
  params: ShiftListParams = {}
): Promise<ShiftListResult> {
  return invoke<ShiftListResult>(Channel.shiftList, params);
}

export async function getShift(id: string): Promise<ShiftDetail> {
  return invoke<ShiftDetail>(Channel.shiftGet, { id });
}
