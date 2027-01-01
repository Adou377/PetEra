// 云端 HTTP API：复用 electron/backend/register.ts 的同一份信道注册表与业务 handler，
// 不复制任何业务口径；统一解包 → 会话鉴权 → 请求级租户上下文 → handler。
// 与桌面 IPC 的差别仅在传输层（HTTP Bearer token + opId），符合 FR-09。
import type { IncomingMessage, ServerResponse } from "node:http";
import { registerAll } from "../../../electron/backend/register";
import { getChannelRegistry, type Ctx, type Handler } from "../../../electron/src/ipc";
import { cloudGetSession } from "../../../electron/backend/cloud-auth";
import { getPrisma } from "../../../electron/backend/runtime";
import { runWithPgRls } from "../db/pg-rls";
import { runWithRequestContext } from "../request-context";
import { withIdempotency } from "../idempotency";
import { Channel } from "../ipc/channels";

/**
 * 桌面专属信道，云端 HTTP 服务拒绝：
 * - 本地 SQLite 认证信道：云端库没有本机租户上下文，签发的 better-auth Session 无 storeId，
 *   浏览器拿它访问业务信道必然 401「未登录或会话已过期」；Web 登录统一走 cloud:*；
 * - 本地存储/备份与离线凭据签发依赖 Electron safeStorage 与本机文件对话框。
 */
const DESKTOP_ONLY_CHANNELS = new Set<string>([
  Channel.authSignIn,
  Channel.authSignOut,
  Channel.authGetSession,
  Channel.authRegister,
  Channel.authCheckInitialized,
  Channel.cloudIssueOfflineCredential,
  Channel.storageInfo,
  Channel.storageBackup,
  Channel.storageListBackups,
  Channel.storageRestore,
  Channel.storageOpenDir,
  Channel.storageOpenBackupDir,
  Channel.storageChooseBackupDir,
  Channel.storageResetBackupDir,
  // 单机数据导入：本机 SQLite 读取只能在桌面主进程执行，云端无本机库
  Channel.localImportStatus,
  Channel.localImportBegin,
  Channel.localImportChunk,
  Channel.localImportFinish,
]);

export type HttpApiOptions = {
  /** 会话校验器，默认走云端 Session 表 */
  verifySession?: (token: string) => Promise<{ ok: boolean; user?: { id: string; storeId: string } }>;
};

/**
 * 跨域白名单：
 * - 桌面端生产（app://bundle 自定义源）默认放行：无 cookie，鉴权只认 Bearer token，放开源不影响凭证安全；
 * - 本地开发（Next dev 3000 → API 3001 跨端口）默认放行 localhost:3000 / 127.0.0.1:3000；
 * - 生产同源经 Nginx 反代无需 CORS；独立域名部署需显式设置 CLOUD_ALLOWED_ORIGINS。
 */
const DESKTOP_APP_ORIGIN = "app://bundle";

function allowedOrigins(): string[] {
  const raw =
    process.env.CLOUD_ALLOWED_ORIGINS ??
    (process.env.NODE_ENV !== "production" ? "http://localhost:3000,http://127.0.0.1:3000" : "");
  const list = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return [DESKTOP_APP_ORIGIN, ...list];
}

function applyCors(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins().includes(origin)) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Op-Id");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Max-Age", "600");
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return true;
  }
  return false;
}

let registered = false;
function ensureRegistry(): void {
  if (registered) return;
  registerAll();
  registered = true;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

/**
 * 解析客户端 IP（P2-10）：仅在显式声明可信代理（CLOUD_TRUST_PROXY=true/1）时
 * 采信 X-Forwarded-For 首段，否则一律取 TCP 对端地址，避免伪造头绕过短信 IP 频控。
 */
export function resolveClientIp(req: IncomingMessage): string {
  const trustProxy = ["true", "1"].includes(
    (process.env.CLOUD_TRUST_PROXY ?? process.env.TRUST_PROXY ?? "").trim().toLowerCase()
  );
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    const raw = Array.isArray(xff) ? xff[0] : xff;
    const first = raw?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress ?? "";
}

export function createAppHttpHandler(opts: HttpApiOptions = {}) {
  ensureRegistry();
  const registry = getChannelRegistry();
  const verifySession = opts.verifySession ?? cloudGetSession;

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      if (applyCors(req, res)) return;
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, { ok: true });
        return;
      }
      const match = /^\/api\/app\/(.+)$/.exec(url.pathname);
      if (!match || req.method !== "POST") {
        sendJson(res, 404, { error: "未找到接口", code: "NOT_FOUND" });
        return;
      }
      const channel = decodeURIComponent(match[1]!);
      if (DESKTOP_ONLY_CHANNELS.has(channel)) {
        sendJson(res, 403, { error: "该功能仅桌面端可用", code: "DESKTOP_ONLY" });
        return;
      }
      const spec = registry.get(channel) as { auth: boolean; handler: Handler } | undefined;
      if (!spec) {
        sendJson(res, 404, { error: `未知信道：${channel}`, code: "UNKNOWN_CHANNEL" });
        return;
      }

      const authHeader = req.headers.authorization ?? "";
      const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      // 请求体中的 storeId 一律忽略，租户由服务端会话注入（FR-06）
      const raw = await new Promise<string>((resolve, reject) => {
        let text = "";
        req.on("data", (chunk) => {
          text += chunk;
          if (text.length > 2 * 1024 * 1024) reject(new Error("请求体过大"));
        });
        req.on("end", () => resolve(text));
        req.on("error", reject);
      });
      const body = raw ? (JSON.parse(raw) as { args?: unknown; opId?: string }) : {};
      const opId = (req.headers["x-op-id"] as string | undefined) || body.opId;

      let userId: string | null = null;
      let storeId: string | null = null;
      if (spec.auth) {
        const session = await verifySession(token);
        if (!session.ok || !session.user?.storeId) {
          sendJson(res, 401, { error: "未登录或会话已过期", code: "UNAUTHENTICATED" });
          return;
        }
        userId = session.user.id;
        storeId = session.user.storeId;
      }

      const clientIp = resolveClientIp(req);
      const ctx: Ctx = { userId, storeId, mode: "CLOUD", token, opId, clientIp };
      const runHandler = () =>
        withIdempotency(ctx, channel, () => spec.handler(body.args, ctx));
      // 已鉴权请求在单事务内绑定 app.store_id，保证 PG RLS 与查询同连接；
      // 免登录信道（cloud:register / invitation:* 等）由各 handler 自行管理事务与 RLS 上下文。
      const result = storeId
        ? await runWithPgRls(
            getPrisma(),
            { userId, storeId, mode: "CLOUD", token, opId, clientIp },
            storeId,
            runHandler
          )
        : await runWithRequestContext(
            { userId, storeId, mode: "CLOUD", token, opId, clientIp },
            runHandler
          );
      sendJson(res, 200, { result });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const status = /未登录或会话已过期/.test(message) ? 401 : 400;
      sendJson(res, status, {
        error: message,
        code: status === 401 ? "UNAUTHENTICATED" : "BAD_REQUEST",
      });
    }
  };
}
