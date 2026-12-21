// 服务模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/services.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  ServiceView,
  ServiceCategoryView,
  CreateCategoryInput,
  CreateServiceInput,
  UpdateServiceInput,
  ServiceCreateResult,
  ServiceActionResult,
} from "@/lib/contract/services";

export type * from "@/lib/contract/services";

export const listServices = createInvoke<ServiceView[]>(Channel.serviceList);

export const listServiceCategories = createInvoke<ServiceCategoryView[]>(
  Channel.serviceCategories
);

export const createServiceCategory = createInvoke<
  ServiceCreateResult,
  CreateCategoryInput
>("service:createCategory");

export const createService = createInvoke<ServiceCreateResult, CreateServiceInput>(
  "service:createService"
);

export const updateService = createInvoke<ServiceActionResult, UpdateServiceInput>(
  "service:updateService"
);

export async function updateServiceStatus(
  serviceId: string,
  status: "ON_SALE" | "OFF_SALE"
): Promise<ServiceActionResult> {
  return invoke<ServiceActionResult>("service:updateStatus", {
    serviceId,
    status,
  });
}
