// 营销模块 · 渲染进程 wrapper（P1-D）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { createInvoke } from "@/lib/ipc/action";
import type {
  CouponTemplateView,
  CreateCouponTemplateInput,
  ActionResult,
  IssueCouponInput,
  IssueCouponResult,
  ClaimCouponInput,
  CouponView,
  ListCouponsInput,
  ListCouponsResult,
  PreviewCouponInput,
  PreviewCouponResult,
} from "@/lib/contract/marketing";

export type * from "@/lib/contract/marketing";

export const listCouponTemplates = createInvoke<CouponTemplateView[]>(
  Channel.marketingListTemplates
);

export const createCouponTemplate = createInvoke<
  ActionResult,
  CreateCouponTemplateInput
>(Channel.marketingCreateTemplate);

export async function toggleCouponTemplate(
  templateId: string,
  status: "ON_SALE" | "OFF_SALE"
): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.marketingToggleTemplate, { templateId, status });
}

export const issueCoupon = createInvoke<IssueCouponResult, IssueCouponInput>(
  Channel.marketingIssueCoupon
);

export const claimCoupon = createInvoke<ActionResult, ClaimCouponInput>(
  Channel.marketingClaimCoupon
);

export async function listCoupons(input?: ListCouponsInput): Promise<ListCouponsResult> {
  return invoke<ListCouponsResult>(Channel.marketingListCoupons, input ?? {});
}

export const previewCoupon = createInvoke<PreviewCouponResult, PreviewCouponInput>(
  Channel.marketingPreviewCoupon
);

// 作废券（AVAILABLE → CANCELLED）
export async function cancelCoupon(couponId: string): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.marketingCancelCoupon, { couponId });
}

// 会员持券（收银台选会员后展示可用券）
export async function memberCoupons(
  memberId: string,
  includeUnavailable = false
): Promise<CouponView[]> {
  return invoke<CouponView[]>(Channel.marketingMemberCoupons, {
    memberId,
    includeUnavailable,
  });
}
