// 营销模块 · 渲染进程 wrapper（P1-D）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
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

export type {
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

export async function listCouponTemplates(): Promise<CouponTemplateView[]> {
  return invoke<CouponTemplateView[]>(Channel.marketingListTemplates);
}

export async function createCouponTemplate(input: CreateCouponTemplateInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.marketingCreateTemplate, input);
}

export async function toggleCouponTemplate(
  templateId: string,
  status: "ON_SALE" | "OFF_SALE"
): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.marketingToggleTemplate, { templateId, status });
}

export async function issueCoupon(input: IssueCouponInput): Promise<IssueCouponResult> {
  return invoke<IssueCouponResult>(Channel.marketingIssueCoupon, input);
}

export async function claimCoupon(input: ClaimCouponInput): Promise<ActionResult> {
  return invoke<ActionResult>(Channel.marketingClaimCoupon, input);
}

export async function listCoupons(input?: ListCouponsInput): Promise<ListCouponsResult> {
  return invoke<ListCouponsResult>(Channel.marketingListCoupons, input ?? {});
}

export async function previewCoupon(
  input: PreviewCouponInput
): Promise<PreviewCouponResult> {
  return invoke<PreviewCouponResult>(Channel.marketingPreviewCoupon, input);
}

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