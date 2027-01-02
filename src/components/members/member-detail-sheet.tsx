"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMemberDetailStore } from "@/stores/member-detail";
import { getMemberDetail } from "@/app/(app)/members/actions";
import type { MemberBenefitStatus, MemberLevelView } from "@/lib/contract/members";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { MemberTabs } from "./member-tabs";

export type MemberDetail = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  birthday: string | null;
  gender: string | null;
  remark: string | null;
  memberLevel: string;
  levelLabel: string;
  // 等级视觉（后端派生一次，渲染层只消费）
  /** 等级序号，0-based */
  levelRank: number;
  /** 等级总数 */
  levelTotal: number;
  /** 金属族 1..5 */
  levelFamily: number;
  /** 印记形态 1..5 */
  levelCraft: number;
  /** 族间插值比例 0..1 */
  levelMix: number;
  level: MemberLevelView;
  nextLevel: MemberLevelView | null;
  renewRequireLevelThreshold: boolean;
  memberExpiresAt: string | null;
  lastRechargeAt: string | null;
  benefitStatus: MemberBenefitStatus;
  benefitReason: string | null;
  balance: number;
  giftBalance: number;
  accumulatedDiscount: number;
  createdAt: string;
  pets: PetDetail[];
  balanceLogs: BalanceLogDetail[];
  coupons: MemberCouponDetail[];
};

export type MemberCouponDetail = {
  id: string;
  code: string;
  templateName: string;
  type: "FIXED_AMOUNT" | "DISCOUNT";
  threshold: number;
  value: number;
  status: "AVAILABLE" | "USED" | "EXPIRED" | "CANCELLED";
  expiresAt: string;
  usedAt: string | null;
};

export type PetDetail = {
  id: string;
  name: string;
  breed: string | null;
  gender: string | null;
  birthday: string | null;
  weight: number | null;
  isNeutered: boolean;
  allergies: string | null;
  notes: string | null;
  vaccines: VaccineDetail[];
  dewormRecords: DewormDetail[];
};

export type VaccineDetail = {
  id: string;
  name: string;
  vaccineDate: string;
  nextDueDate: string | null;
  vetName: string | null;
  notes: string | null;
};

export type DewormDetail = {
  id: string;
  name: string;
  dewormDate: string;
  nextDueDate: string | null;
  vetName: string | null;
  notes: string | null;
};

export type BalanceLogDetail = {
  id: string;
  type: string;
  amount: number;
  giftAmount: number;
  balanceAfter: number;
  orderId: string | null;
  remark: string | null;
  createdAt: string;
};

export function MemberDetailSheet() {
  const { open, selectedMemberId, closeDetail, openDetail } = useMemberDetailStore();
  const searchParams = useSearchParams();
  const [member, setMember] = useState<MemberDetail | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  // 加载中 = 已打开但尚未加载到当前所选会员的数据
  const loading = open && (loadedId !== selectedMemberId || member === null);

  // 支持通过 ?member=<id> 深链打开（全局搜索结果跳转用）：响应参数变化（含同页跳转）
  useEffect(() => {
    const memberId = searchParams.get("member");
    if (!memberId) return;
    openDetail(memberId);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("member");
    const qs = params.toString();
    window.history.replaceState({}, "", qs ? `/members?${qs}` : "/members");
  }, [searchParams, openDetail]);

  const loadMember = useCallback((memberId: string) => {
    void getMemberDetail(memberId)
      .then((data) => {
        if (!data) return;
        setMember({
          ...data,
          birthday: data.birthday?.toISOString() ?? null,
          createdAt: data.createdAt.toISOString(),
          memberExpiresAt: data.memberExpiresAt?.toISOString() ?? null,
          lastRechargeAt: data.lastRechargeAt?.toISOString() ?? null,
          balance: Number(data.balance),
          giftBalance: Number(data.giftBalance),
          accumulatedDiscount: Number(data.accumulatedDiscount),
          pets: data.pets.map((p) => ({
            ...p,
            birthday: p.birthday?.toISOString() ?? null,
            weight: p.weight ? Number(p.weight) : null,
            vaccines: p.vaccines.map((v) => ({
              ...v,
              vaccineDate: v.vaccineDate.toISOString(),
              nextDueDate: v.nextDueDate?.toISOString() ?? null,
            })),
            dewormRecords: p.dewormRecords.map((d) => ({
              ...d,
              dewormDate: d.dewormDate.toISOString(),
              nextDueDate: d.nextDueDate?.toISOString() ?? null,
            })),
          })),
          balanceLogs: data.balanceLogs.map((l) => ({
            ...l,
            createdAt: l.createdAt.toISOString(),
          })),
          coupons: data.coupons.map((c) => ({
            ...c,
            expiresAt: c.expiresAt.toISOString(),
            usedAt: c.usedAt?.toISOString() ?? null,
          })),
        });
        setLoadedId(memberId);
      })
      .catch(() => {
        setMember(null);
        setLoadedId(null);
      });
  }, []);

  useEffect(() => {
    if (!open || !selectedMemberId) return;
    void loadMember(selectedMemberId);
  }, [open, selectedMemberId, loadMember]);

  // 资产看板储值成功后刷新会员详情
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as { memberId?: string } | undefined;
      if (detail?.memberId) void loadMember(detail.memberId);
    };
    window.addEventListener("member-changed", handler);
    return () => window.removeEventListener("member-changed", handler);
  }, [loadMember]);

  // 门店等级配置变更后刷新已打开的详情（等级名 / 金属族 / 顺序都会变）
  useEffect(() => {
    const handler = () => {
      if (!selectedMemberId) return;
      void loadMember(selectedMemberId);
    };
    window.addEventListener("member-levels-changed", handler);
    return () => window.removeEventListener("member-levels-changed", handler);
  }, [loadMember, selectedMemberId]);

  return (
    <Sheet open={open} onOpenChange={(v) => !v && closeDetail()}>
      <SheetContent
        side="right"
        size="lg"
      >
        <SheetHeader className="border-b border-border/60 px-6 py-4">
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-4 w-56" />
            </div>
          ) : member ? (
            <>
              <SheetTitle className="text-title">{member.name}</SheetTitle>
              <div className="text-caption text-muted-foreground">
                {member.phone}
                {member.wechat ? ` · 微信 ${member.wechat}` : ""}
              </div>
            </>
          ) : (
            <SheetTitle className="text-title">会员详情</SheetTitle>
          )}
        </SheetHeader>
        {loading ? (
          <div className="space-y-4 p-6">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : member ? (
          <MemberTabs member={member} />
        ) : (
          <div className="p-6 text-body text-muted-foreground">未找到会员</div>
        )}
      </SheetContent>
    </Sheet>
  );
}
