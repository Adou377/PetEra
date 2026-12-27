"use client";

// 全站会员/宠物快速查档统一入口（渲染进程 wrapper）
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type { MemberLookupItem } from "@/lib/contract/member-lookup";

export type { MemberLookupItem } from "@/lib/contract/member-lookup";
export { MEMBER_LOOKUP_HINT } from "@/lib/contract/member-lookup";

export async function searchMemberDirectory(query: string): Promise<MemberLookupItem[]> {
  return invoke<MemberLookupItem[]>(Channel.memberLookup, { query });
}

/** 按 id 批量回查最新会员档案（最近查档 / 带入动作前刷新用，杜绝旧余额快照） */
export async function loadMemberDirectoryByIds(ids: string[]): Promise<MemberLookupItem[]> {
  if (ids.length === 0) return [];
  return invoke<MemberLookupItem[]>(Channel.memberLookupByIds, { ids });
}
