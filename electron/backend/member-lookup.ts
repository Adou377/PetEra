// 全站会员/宠物快速查档唯一实现。
// 检索顺序与提示保持一致：姓名 → 宠物名 → 手机号 → 微信号。
// 预约 / 寄养 / 收银台 / 顶栏查档均复用本文件的 queryMemberDirectory 与 toMemberDirectoryItem。
import { prisma } from "@/lib/prisma";
import { resolveMemberBenefit } from "@/lib/ledger";
import { memberMatchRank } from "@/lib/member-lookup-rank";
import type { Ctx } from "../src/ipc";
import type { MemberLookupItem } from "@/lib/contract/member-lookup";
import type { PosMember } from "@/lib/contract/pos";

const CANDIDATE_LIMIT = 50;
const RESULT_LIMIT = 8;

export type DirectoryRow = {
  id: string;
  name: string;
  phone: string;
  wechat: string | null;
  memberLevel: string;
  memberExpiresAt: Date | null;
  balance: unknown;
  giftBalance: unknown;
  createdAt: Date;
  pets: { id: string; name: string; breed: string | null }[];
};

type BenefitSettings = {
  suspendBenefitOnZeroBalance: boolean;
  requireFullBalancePay: boolean;
} | null | undefined;

export type MemberViewSource = {
  id: string;
  name: string;
  phone: string;
  memberLevel: string;
  memberExpiresAt: Date | null;
  balance: unknown;
  giftBalance: unknown;
  pets?: { name: string }[];
};

/** 会员档案 + 门店规则 → 统一会员视图（权益状态与折扣由服务端判定） */
export function toMemberDirectoryItem(
  m: MemberViewSource,
  settings: BenefitSettings = undefined,
  checkedInBoardingCount = 0,
  orderTotalCents?: number
): MemberLookupItem {
  const benefit = resolveMemberBenefit(m, settings, orderTotalCents);
  return {
    id: m.id,
    name: m.name,
    phone: m.phone,
    petNames: (m.pets ?? []).map((p) => p.name),
    memberLevel: m.memberLevel,
    levelLabel: benefit.level.label,
    memberExpiresAt: m.memberExpiresAt ? m.memberExpiresAt.toISOString() : null,
    benefitStatus: benefit.status,
    benefitReason: benefit.reason,
    balance: Number(m.balance),
    giftBalance: Number(m.giftBalance),
    serviceDiscount: benefit.serviceDiscount,
    productDiscount: benefit.productDiscount,
    boardingDiscount: benefit.boardingDiscount,
    checkedInBoardingCount,
  };
}

export function toPosMember(
  m: MemberViewSource,
  settings: BenefitSettings = undefined,
  orderTotalCents?: number
): PosMember {
  const { checkedInBoardingCount: _ignored, ...posMember } = toMemberDirectoryItem(
    m,
    settings,
    0,
    orderTotalCents
  );
  return posMember;
}

/**
 * 唯一候选检索：按「姓名 → 宠物名 → 手机号 → 微信号」匹配并固定排序。
 * 排序优先级：精确姓名 > 姓名前缀 > 宠物名命中 > 手机号/微信号命中；同组按 createdAt desc。
 */
export async function queryMemberDirectory(qRaw?: string): Promise<DirectoryRow[]> {
  const q = (qRaw ?? "").trim();
  if (!q) return [];

  const candidates = await prisma.member.findMany({
    where: {
      OR: [
        { name: { contains: q } },
        { pets: { some: { name: { contains: q } } } },
        { phone: { contains: q } },
        { wechat: { contains: q } },
      ],
    },
    include: {
      pets: {
        select: { id: true, name: true, breed: true },
        orderBy: { createdAt: "asc" },
      },
    },
    take: CANDIDATE_LIMIT,
    orderBy: { createdAt: "desc" },
  });

  return candidates
    .map((m) => ({
      m,
      // P2-17：排序判定必须与检索（SQLite LIKE）用同一套大小写规则 ——
      //   SQLite 只对 ASCII 不区分大小写，JS toLowerCase 对全部 Unicode 转小写。
      //   两者不一致会让「精确命中」的记录排在「前缀命中」后面。
      rank: memberMatchRank(
        m.name,
        m.pets.map((p) => p.name),
        q
      ),
    }))
    .sort((a, b) => a.rank - b.rank || b.m.createdAt.getTime() - a.m.createdAt.getTime())
    .slice(0, RESULT_LIMIT)
    .map((r) => r.m);
}

async function loadSettings(): Promise<BenefitSettings> {
  return prisma.storeSettings.findUnique({ where: { id: 1 } });
}

async function countCheckedIn(memberIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (memberIds.length === 0) return map;
  const rows = await prisma.boarding.findMany({
    where: { memberId: { in: memberIds }, status: "CHECKED_IN" },
    select: { memberId: true },
  });
  for (const r of rows) map.set(r.memberId, (map.get(r.memberId) ?? 0) + 1);
  return map;
}

async function toLookupItems(
  rows: MemberViewSource[],
  settings: BenefitSettings
): Promise<MemberLookupItem[]> {
  const counts = await countCheckedIn(rows.map((r) => r.id));
  return rows.map((m) => toMemberDirectoryItem(m, settings, counts.get(m.id) ?? 0));
}

/** 顶栏查档 / 收银台换人共用的查档 handler */
export async function searchMemberDirectory(
  args: { query?: string },
  _ctx: Ctx
): Promise<MemberLookupItem[]> {
  const [rows, settings] = await Promise.all([
    queryMemberDirectory(args?.query ?? ""),
    loadSettings(),
  ]);
  return toLookupItems(rows, settings);
}

/**
 * 按 id 批量取最新会员档案：最近查档只存 id，展示与带入前都通过本 handler 回查，
 * 避免 localStorage 里的余额 / 赠送金 / 权益 / 在住寄养数快照过期。
 * 返回顺序与入参一致，已删除的 id 自动跳过。
 */
export async function getMemberDirectoryByIds(
  args: { ids?: string[] },
  _ctx: Ctx
): Promise<MemberLookupItem[]> {
  const ids = (args?.ids ?? []).filter((id): id is string => typeof id === "string" && id.length > 0);
  if (ids.length === 0) return [];
  const [rows, settings] = await Promise.all([
    prisma.member.findMany({
      where: { id: { in: ids } },
      include: {
        pets: {
          select: { id: true, name: true, breed: true },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    loadSettings(),
  ]);
  const byId = new Map<string, MemberViewSource>(rows.map((r) => [r.id, r]));
  const ordered = ids.map((id) => byId.get(id)).filter((r): r is MemberViewSource => !!r);
  return toLookupItems(ordered, settings);
}

export async function getMemberDirectoryById(
  args: { memberId?: string },
  ctx: Ctx
): Promise<MemberLookupItem | null> {
  const memberId = args?.memberId;
  if (!memberId) return null;
  const items = await getMemberDirectoryByIds({ ids: [memberId] }, ctx);
  return items[0] ?? null;
}
