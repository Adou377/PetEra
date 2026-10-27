// 服务模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/services.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  ServiceView,
  ServiceCategoryView,
  CreateCategoryInput,
  CreateServiceInput,
  UpdateServiceInput,
  ServiceCreateResult,
  ServiceActionResult,
} from "@/lib/contract/services";

export type {
  ServiceView,
  ServiceCategoryView,
  CreateCategoryInput,
  CreateServiceInput,
  UpdateServiceInput,
  ServiceCreateResult,
  ServiceActionResult,
} from "@/lib/contract/services";

export async function listServices(): Promise<ServiceView[]> {
  return invoke<ServiceView[]>(Channel.serviceList);
}

export async function listServiceCategories(): Promise<ServiceCategoryView[]> {
  return invoke<ServiceCategoryView[]>(Channel.serviceCategories);
}

export async function createServiceCategory(
  input: CreateCategoryInput
): Promise<ServiceCreateResult> {
  return invoke<ServiceCreateResult>("service:createCategory", input);
}

export async function createService(
  input: CreateServiceInput
): Promise<ServiceCreateResult> {
  return invoke<ServiceCreateResult>("service:createService", input);
}

export async function updateService(
  input: UpdateServiceInput
): Promise<ServiceActionResult> {
  return invoke<ServiceActionResult>("service:updateService", input);
}

export async function updateServiceStatus(
  serviceId: string,
  status: "ON_SALE" | "OFF_SALE"
): Promise<ServiceActionResult> {
  return invoke<ServiceActionResult>("service:updateStatus", {
    serviceId,
    status,
  });
}