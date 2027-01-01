// IPC 分发器：信道注册表 = 白名单。渲染进程信封 { args, token } 解包 → 鉴权 → 调用 handler。
// 单店单老板形态：登录后拥有全部业务功能，不再区分角色 / 权限点，也不再写操作审计。
// P0 起：会话解析结果注入请求级租户上下文（AsyncLocalStorage），与后续 HTTP API 共用；
// storeId 只能由服务端从会话注入，禁止业务 handler 从 args 读取。
import { ipcMain } from "electron";
import type { SessionUser } from "@/lib/contract/auth";
import { runWithRequestContext, type RequestMode } from "@/lib/request-context";
import { withIdempotency } from "@/lib/idempotency";

export type Ctx = {
  userId: string | null;
  /** 服务端从会话解析的租户 ID（P0 单机模式暂为 null，P1 起强制注入） */
  storeId: string | null;
  /** 运行模式：桌面端本地库固定 LOCAL */
  mode: RequestMode;
  /** 请求信封携带的会话 token（供 auth:getSession / signOut 等 handler 读取） */
  token: string;
  /** 资金类写操作的幂等键（P3 启用，由信封头传入） */
  opId?: string;
  /** 客户端 IP（HTTP 入口注入；桌面 IPC 无此字段） */
  clientIp?: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Handler<A = any, R = unknown> = (args: A, ctx: Ctx) => R | Promise<R>;

type Spec = {
  auth: boolean;
  handler: Handler;
};

const registry = new Map<string, Spec>();

export function registerChannel(
  name: string,
  handler: Handler,
  opts: { auth?: boolean } = {}
): void {
  registry.set(name, { auth: opts.auth ?? true, handler });
}

/** 供 HTTP API 复用同一份信道→handler 注册表（IPC 与 HTTP 口径唯一） */
export function getChannelRegistry(): ReadonlyMap<string, { auth: boolean; handler: Handler }> {
  return registry;
}

/**
 * 安装监听。verify 由调用方注入（校验 token 并返回会话用户，P1 起含 storeId）。
 */
export function setupIpc(verify: (token: string) => Promise<SessionUser | null>): void {
  for (const [name, spec] of registry) {
    ipcMain.handle(
      "app:" + name,
      async (_event, envelope: { args?: unknown; token?: string; opId?: string } | undefined) => {
        const args = envelope?.args;
        const token = envelope?.token ?? "";
        const ctx: Ctx = {
          userId: null,
          storeId: null,
          mode: "LOCAL",
          token,
          opId: envelope?.opId,
        };
        try {
          if (spec.auth) {
            const user = await verify(token);
            if (!user) throw new Error("未登录或会话已过期");
            ctx.userId = user.id;
            ctx.storeId = user.storeId ?? null;
          }
          return await runWithRequestContext(
            {
              userId: ctx.userId,
              storeId: ctx.storeId,
              mode: ctx.mode,
              token,
              opId: ctx.opId,
              clientIp: ctx.clientIp,
            },
            () => withIdempotency(ctx, name, () => spec.handler(args, ctx))
          );
        } catch (e) {
          // Error 经 IPC 序列化回渲染进程 → invoke reject（保留 message）
          throw e instanceof Error ? e : new Error(String(e));
        }
      }
    );
  }
}
