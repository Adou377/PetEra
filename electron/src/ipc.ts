// IPC 分发器：信道注册表 = 白名单。渲染进程信封 { args, token } 解包 → 鉴权 → 调用 handler。
// 单店单老板形态：登录后拥有全部业务功能，不再区分角色 / 权限点，也不再写操作审计。
import { ipcMain } from "electron";
import type { SessionUser } from "@/lib/contract/auth";

export type Ctx = {
  userId: string | null;
  /** 请求信封携带的会话 token（供 auth:getSession / signOut 等 handler 读取） */
  token: string;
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

/**
 * 安装监听。verify 由调用方注入（主进程 better-auth 校验 token）。
 */
export function setupIpc(verify: (token: string) => Promise<SessionUser | null>): void {
  for (const [name, spec] of registry) {
    ipcMain.handle(
      "app:" + name,
      async (_event, envelope: { args?: unknown; token?: string } | undefined) => {
        const args = envelope?.args;
        const token = envelope?.token ?? "";
        const ctx: Ctx = { userId: null, token };
        try {
          if (spec.auth) {
            const user = await verify(token);
            if (!user) throw new Error("未登录或会话已过期");
            ctx.userId = user.id;
          }
          return await spec.handler(args, ctx);
        } catch (e) {
          // Error 经 IPC 序列化回渲染进程 → invoke reject（保留 message）
          throw e instanceof Error ? e : new Error(String(e));
        }
      }
    );
  }
}
