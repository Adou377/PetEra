// 套餐模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/packages.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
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

export type {
  PackageItemView,
  PackageTypeView,
  CreatePackageTypeInput,
  PackageCreateResult,
  PackageActionResult,
  SoldPackageView,
  RedemptionView,
  RedemptionListInput,
  RedemptionListResult,
  PackageFormData,
} from "@/lib/contract/packages";

export async function listPackageTypes(): Promise<PackageTypeView[]> {
  return invoke<PackageTypeView[]>(Channel.packageList);
}

export async function createPackageType(
  input: CreatePackageTypeInput
): Promise<PackageCreateResult> {
  return invoke<PackageCreateResult>(Channel.packageCreate, input);
}

export async function togglePackageStatus(
  packageTypeId: string,
  status: "ON_SALE" | "OFF_SALE"
): Promise<PackageActionResult> {
  return invoke<PackageActionResult>("package:toggleStatus", {
    packageTypeId,
    status,
  });
}

export async function listSoldPackages(): Promise<SoldPackageView[]> {
  return invoke<SoldPackageView[]>("package:sold");
}

export async function listRedemptions(
  params: RedemptionListInput = {}
): Promise<RedemptionListResult> {
  return invoke<RedemptionListResult>("package:redemptions", params);
}

export async function getPackageFormData(): Promise<PackageFormData> {
  return invoke<PackageFormData>("package:formData");
}