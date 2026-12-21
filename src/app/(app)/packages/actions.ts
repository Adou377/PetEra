// 套餐模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/packages.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  PackageTypeView,
  CreatePackageTypeInput,
  PackageCreateResult,
  PackageActionResult,
  SoldPackageView,
  RedemptionListInput,
  RedemptionListResult,
  PackageFormData,
} from "@/lib/contract/packages";

export type * from "@/lib/contract/packages";

export const listPackageTypes = createInvoke<PackageTypeView[]>(Channel.packageList);

export const createPackageType = createInvoke<
  PackageCreateResult,
  CreatePackageTypeInput
>(Channel.packageCreate);

export async function togglePackageStatus(
  packageTypeId: string,
  status: "ON_SALE" | "OFF_SALE"
): Promise<PackageActionResult> {
  return invoke<PackageActionResult>("package:toggleStatus", {
    packageTypeId,
    status,
  });
}

export const listSoldPackages = createInvoke<SoldPackageView[]>("package:sold");

export async function listRedemptions(
  params: RedemptionListInput = {}
): Promise<RedemptionListResult> {
  return invoke<RedemptionListResult>("package:redemptions", params);
}

export const getPackageFormData = createInvoke<PackageFormData>("package:formData");
