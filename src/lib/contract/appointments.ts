// 预约模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type AppointmentStatus =
  | "PENDING"
  | "CONFIRMED"
  | "CHECKED_IN"
  | "CANCELLED"
  | "COMPLETED";

export type AppointmentView = {
  id: string;
  kind: "SERVICE" | "BOARDING";
  status: AppointmentStatus;
  startAt: string;
  endAt: string;
  memberName: string | null;
  memberPhone: string | null;
  petName: string | null;
  staffName: string | null;
  serviceName: string | null;
  cageCode: string | null;
  note: string | null;
  orderId: string | null;
};

export type AppointmentFormService = {
  id: string;
  name: string;
  standardPrice: number;
  durationMin: number | null;
};

export type AppointmentFormStaff = {
  id: string;
  name: string;
};

export type AppointmentFreeCage = {
  id: string;
  code: string;
  size: "LARGE" | "MEDIUM" | "SMALL";
};

export type AppointmentFormData = {
  services: AppointmentFormService[];
  staff: AppointmentFormStaff[];
  freeCages: AppointmentFreeCage[];
};

export type AppointmentMember = {
  id: string;
  name: string;
  phone: string;
  pets: { id: string; name: string }[];
};

export type CreateAppointmentInput = {
  kind: "SERVICE" | "BOARDING";
  memberId?: string | null;
  petId?: string | null;
  staffId?: string | null;
  serviceId?: string | null;
  cageId?: string | null;
  startAt: string;
  endAt: string;
  note?: string | null;
};

export type AppointmentCreateResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export type AppointmentActionResult =
  | { ok: true }
  | { ok: false; error: string };

export type AppointmentCheckInResult =
  | { ok: true; orderId?: string }
  | { ok: false; error: string };