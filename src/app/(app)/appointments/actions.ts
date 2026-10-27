// 预约模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/appointments.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  AppointmentView,
  AppointmentFormData,
  AppointmentMember,
  CreateAppointmentInput,
  AppointmentCreateResult,
  AppointmentActionResult,
  AppointmentCheckInResult,
} from "@/lib/contract/appointments";

export type {
  AppointmentView,
  AppointmentFormData,
  AppointmentMember,
  CreateAppointmentInput,
  AppointmentCreateResult,
  AppointmentActionResult,
  AppointmentCheckInResult,
} from "@/lib/contract/appointments";

export async function listAppointments(
  rangeStart: Date,
  rangeEnd: Date
): Promise<AppointmentView[]> {
  return invoke<AppointmentView[]>(Channel.appointmentList, {
    rangeStart: rangeStart.toISOString(),
    rangeEnd: rangeEnd.toISOString(),
  });
}

export async function getAppointmentFormData(): Promise<AppointmentFormData> {
  return invoke<AppointmentFormData>("appointment:formData");
}

export async function searchAppointmentMembers(
  query: string
): Promise<AppointmentMember[]> {
  return invoke<AppointmentMember[]>("appointment:searchMembers", { query });
}

export async function createAppointment(
  input: CreateAppointmentInput
): Promise<AppointmentCreateResult> {
  return invoke<AppointmentCreateResult>(Channel.appointmentCreate, input);
}

export async function checkInAppointment(
  appointmentId: string
): Promise<AppointmentCheckInResult> {
  return invoke<AppointmentCheckInResult>(Channel.appointmentCheckIn, {
    appointmentId,
  });
}

export async function updateAppointmentStatus(
  appointmentId: string,
  status: "PENDING" | "CONFIRMED" | "COMPLETED" | "CANCELLED"
): Promise<AppointmentActionResult> {
  return invoke<AppointmentActionResult>(Channel.appointmentUpdate, {
    appointmentId,
    status,
  });
}