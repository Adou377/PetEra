"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMemberDetailStore } from "@/stores/member-detail";
import { getMemberDetail } from "@/app/(app)/members/actions";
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
  growthValue: number;
  balance: number;
  createdAt: string;
  pets: PetDetail[];
  pointsBatches: PointsBatchDetail[];
  growthLogs: GrowthLogDetail[];
  pointsLogs: PointsLogDetail[];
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

export type PointsBatchDetail = {
  id: string;
  totalPoints: number;
  remainingPoints: number;
  expiresAt: string;
  createdAt: string;
};

export type GrowthLogDetail = {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  source: string;
  remark: string | null;
  createdAt: string;
};

export type PointsLogDetail = {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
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
          balance: Number(data.balance),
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
          pointsBatches: data.pointsBatches.map((b) => ({
            ...b,
            expiresAt: b.expiresAt.toISOString(),
            createdAt: b.createdAt.toISOString(),
          })),
          growthLogs: data.growthLogs.map((l) => ({
            ...l,
            createdAt: l.createdAt.toISOString(),
          })),
          pointsLogs: data.pointsLogs.map((l) => ({
            ...l,
            createdAt: l.createdAt.toISOString(),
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

  return (
    <Sheet open={open} onOpenChange={(v) => !v && closeDetail()}>
      <SheetContent
        side="right"
        className="w-full data-[side=right]:sm:max-w-[560px]"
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
