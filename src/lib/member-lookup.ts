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
