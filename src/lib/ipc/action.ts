import { invoke } from "./client";

/**
 * 生成单信道 IPC 包装函数，收敛 actions.ts 的机械样板。
 * - 无参数：`createInvoke<TResult>(channel)`
 * - 单参数：`createInvoke<TResult, TInput>(channel)`
 *
 * 多参数、默认入参或需要转换入参的 wrapper 仍显式调用 invoke，
 * 保持导出的函数签名与契约一致。
 */
export function createInvoke<TResult>(channel: string): () => Promise<TResult>;
export function createInvoke<TResult, TInput>(
  channel: string
): (input: TInput) => Promise<TResult>;
export function createInvoke(channel: string): (input?: unknown) => Promise<unknown> {
  return (input?: unknown) => invoke(channel, input);
}
