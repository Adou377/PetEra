// 全局搜索模块 · 渲染进程 wrapper（函数名/签名与原服务端 action 完全一致，组件零改动）
// 原函数体已迁移至 electron/backend/search.ts，此处通过 IPC 调用主进程。
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type { SearchResults } from "@/lib/contract/search";

export type { SearchHit, SearchResults } from "@/lib/contract/search";

export async function globalSearch(query: string): Promise<SearchResults> {
  return invoke<SearchResults>(Channel.searchGlobal, { query });
}