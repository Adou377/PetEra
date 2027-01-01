// 短信验证码服务：统一频控、有效期、尝试次数、一次性消费与 provider 路由。
// 遵循 PRD §10.4 与 D-11：
// - local-mock 仅非生产 + ALLOW_SMS_MOCK=true + SMS_PROVIDER=local-mock 三重同时满足时生效；
// - PNVS 路径验证码由云端托管生成与核验，本地只存 requestId/purpose/invitationId/频控/consumedAt，不存明文或哈希；
// - 核验走 CheckSmsVerifyCode，不重复自研验证码核验口径。
import crypto from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";

export type SmsPurpose = "REGISTER" | "INVITE_ACCEPT" | "RESET_PASSWORD";
export type SmsProvider = "local-mock" | "aliyun-pnvs" | "aliyun-sms";

const SMS_PURPOSES: readonly SmsPurpose[] = ["REGISTER", "INVITE_ACCEPT", "RESET_PASSWORD"];
export function isValidSmsPurpose(value: unknown): value is SmsPurpose {
  return typeof value === "string" && (SMS_PURPOSES as readonly string[]).includes(value);
}

export const SMS_CODE_TTL_MS = 10 * 60 * 1000;
export const SMS_CODE_MAX_ATTEMPTS = 5;
export const SMS_RESEND_INTERVAL_MS = 60 * 1000;
const IP_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const IP_RATE_LIMIT_MAX = 20;

/** PNVS 赠送模板逐字文案已核对（2026-12-30）；赠送模板固定 5 个，不可自定义 */
export const PNVS_TEMPLATES = {
  LOGIN_REGISTER: "100001",
  CHANGE_PHONE: "100002",
  RESET_PASSWORD: "100003",
  BIND_NEW_PHONE: "100004",
  VERIFY_BIND_PHONE: "100005",
} as const;

/** D-11：邀请激活复用赠送模板，未注册用 100001、已注册用 100004 */
export function pnvsTemplateForPurpose(purpose: SmsPurpose, userExists: boolean): string {
  if (purpose === "RESET_PASSWORD") return PNVS_TEMPLATES.RESET_PASSWORD;
  if (purpose === "REGISTER") return PNVS_TEMPLATES.LOGIN_REGISTER;
  return userExists ? PNVS_TEMPLATES.BIND_NEW_PHONE : PNVS_TEMPLATES.LOGIN_REGISTER;
}

/** 手机号规范化：去空格、横线与 +86 / 86 前缀 */
export function normalizePhone(phone: string): string {
  const digits = (phone ?? "").replace(/[\s\-()]/g, "").replace(/^\+?86/, "");
  return /^1\d{10}$/.test(digits) ? digits : "";
}

export function resolveSmsProvider(): SmsProvider {
  const raw = process.env.SMS_PROVIDER ?? "local-mock";
  return raw === "aliyun-pnvs" || raw === "aliyun-sms" ? raw : "local-mock";
}

/**
 * 启动期 fail-fast：
 * - 生产环境禁止任何 mock 短信路径（local-mock / ALLOW_SMS_MOCK）；
 * - 生产环境的阿里云通道必须配置齐全（缺凭据直接拒绝启动，不留到运行时逐个请求失败）；
 * - requireProvider=true（云端 HTTP 服务）时要求显式配置 SMS_PROVIDER，绝不回落默认 local-mock。
 * 桌面单机版不发送短信，仅在桌面启动链显式传入 allowMissingProvider 豁免缺省 provider。
 */
export function assertSmsConfig(opts: { allowMissingProvider?: boolean } = {}): void {
  if (process.env.NODE_ENV !== "production") return;
  const provider = (process.env.SMS_PROVIDER ?? "").trim();
  if (provider === "local-mock" || process.env.ALLOW_SMS_MOCK === "true") {
    throw new Error(
      "[sms] 生产环境禁止 SMS_PROVIDER=local-mock 或 ALLOW_SMS_MOCK=true，服务拒绝启动"
    );
  }
  if (!provider) {
    if (opts.allowMissingProvider) return;
    throw new Error("[sms] 生产环境必须显式配置 SMS_PROVIDER（aliyun-pnvs），服务拒绝启动");
  }
  if (provider !== "aliyun-pnvs") {
    throw new Error(
      `[sms] 生产环境不支持的短信通道 SMS_PROVIDER=${provider}（仅支持 aliyun-pnvs），服务拒绝启动`
    );
  }
  const missing = [
    !process.env.PNVS_ACCESS_KEY_ID && "PNVS_ACCESS_KEY_ID",
    !process.env.PNVS_ACCESS_KEY_SECRET && "PNVS_ACCESS_KEY_SECRET",
    !process.env.PNVS_SIGN_NAME && "PNVS_SIGN_NAME",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`[sms] 生产环境缺少短信配置：${missing.join("、")}，服务拒绝启动`);
  }
}

/** local-mock 三项启用条件必须同时满足 */
export function isMockSmsEnabled(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.ALLOW_SMS_MOCK === "true" &&
    resolveSmsProvider() === "local-mock"
  );
}

const ipRequests = new Map<string, number[]>();

function checkIpRateLimit(key: string): boolean {
  // P2-10：不再因 ip 为空而直接放行 —— 无 IP 时调用方退化为按手机号维度计数，避免省略 ip 绕过频控
  if (!key) return false;
  const now = Date.now();
  const list = (ipRequests.get(key) ?? []).filter((t) => now - t < IP_RATE_LIMIT_WINDOW_MS);
  if (list.length >= IP_RATE_LIMIT_MAX) {
    ipRequests.set(key, list);
    return false;
  }
  list.push(now);
  ipRequests.set(key, list);
  return true;
}

function hashCode(code: string): string {
  return crypto
    .createHash("sha256")
    .update(`petera-sms:${code}:${process.env.BETTER_AUTH_SECRET ?? "dev"}`)
    .digest("hex");
}

export type SendSmsResult =
  | { ok: true; requestId?: string; devCode?: string }
  | { ok: false; error: string };

export type VerifySmsResult =
  | { ok: true; requestId?: string }
  | { ok: false; error: string };

/**
 * 发送验证码并落 SmsCode 记录。
 * devCode 仅在三项护栏全部满足时返回；真实 provider 路径禁止任何验证码明文字段。
 */
export async function sendSmsCode(
  db: PrismaClient,
  input: { phone: string; purpose: SmsPurpose; invitationId?: string; ip?: string; userExists?: boolean }
): Promise<SendSmsResult> {
  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, error: "请输入正确的 11 位手机号" };
  // P2-10：purpose 运行时枚举校验，任意字符串不得形成新的频控桶
  if (!isValidSmsPurpose(input.purpose)) {
    return { ok: false, error: "验证码用途无效" };
  }

  const provider = resolveSmsProvider();
  if (provider === "local-mock" && !isMockSmsEnabled()) {
    return { ok: false, error: "短信服务未启用，请联系管理员配置" };
  }
  // 无客户端 IP 的调用路径（直连 handler / 本地测试）按手机号维度计数，不允许直接放行
  const rateKey = (input.ip ?? "").trim() || `phone:${phone}`;
  if (!checkIpRateLimit(rateKey)) {
    return { ok: false, error: "请求过于频繁，请稍后再试" };
  }

  const now = new Date();
  // P2-10：手机号维度全局冷却（跨 purpose），防止更换 purpose 绕过 60 秒重发限制
  const recent = await db.smsCode.findFirst({
    where: { phone, createdAt: { gt: new Date(now.getTime() - SMS_RESEND_INTERVAL_MS) } },
    orderBy: { createdAt: "desc" },
  });
  if (recent) return { ok: false, error: "验证码发送过于频繁，请 60 秒后再试" };

  // 清理该手机号同用途的历史未消费记录，避免旧码仍可核验
  await db.smsCode.updateMany({
    where: { phone, purpose: input.purpose, consumedAt: null },
    data: { consumedAt: now },
  });

  if (provider === "local-mock") {
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    const row = await db.smsCode.create({
      data: {
        phone,
        codeHash: hashCode(code),
        purpose: input.purpose,
        expiresAt: new Date(now.getTime() + SMS_CODE_TTL_MS),
        attempts: 0,
        provider,
        requestId: `mock-${crypto.randomUUID()}`,
        invitationId: input.invitationId ?? null,
      },
    });
    // 明文验证码只出现在开发控制台与 devCode 响应，禁止写入文件日志或数据库
    console.log(`[sms:mock] ${input.purpose} ${phone} 验证码：${code}`);
    // process.env.NODE_ENV 编译期常量折叠：生产构建剔除 devCode 分支
    if (process.env.NODE_ENV !== "production" && isMockSmsEnabled()) {
      return { ok: true, requestId: row.requestId ?? undefined, devCode: code };
    }
    return { ok: true, requestId: row.requestId ?? undefined };
  }

  // 真实 provider：凭据与赠送签名名称由部署环境提供；未配置时明确报错，不假装发送成功
  const missing = [
    !process.env.PNVS_ACCESS_KEY_ID && "PNVS_ACCESS_KEY_ID",
    !process.env.PNVS_ACCESS_KEY_SECRET && "PNVS_ACCESS_KEY_SECRET",
    !process.env.PNVS_SIGN_NAME && "PNVS_SIGN_NAME",
  ].filter(Boolean);
  if (missing.length > 0) {
    return { ok: false, error: `短信服务未配置：缺少 ${missing.join("、")}` };
  }
  const templateCode = pnvsTemplateForPurpose(input.purpose, input.userExists === true);
  let requestId: string;
  try {
    requestId = await dispatchRealSms({ phone, templateCode, provider });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "短信发送失败，请稍后重试" };
  }
  // PNVS 托管验证码生成与核验：本地不存 codeHash，仅存 requestId 与频控/消费状态
  await db.smsCode.create({
    data: {
      phone,
      codeHash: null,
      purpose: input.purpose,
      expiresAt: new Date(now.getTime() + SMS_CODE_TTL_MS),
      attempts: 0,
      provider,
      requestId,
      invitationId: input.invitationId ?? null,
    },
  });
  return { ok: true, requestId };
}

// ===== 阿里云号码认证服务（PNVS，Dypnsapi 2017-05-25）RPC 调用 =====
// 短信验证码由阿里云托管生成与核验：SendSmsVerifyCode 下发（TemplateParam 占位 ##code##），
// CheckSmsVerifyCode 核验；本地不存储明文/哈希，仅保存 requestId 与频控/消费状态。
const PNVS_API_VERSION = "2017-05-25";

function pnvsEndpoint(): string {
  return (process.env.PNVS_ENDPOINT ?? "https://dypnsapi.aliyuncs.com/").trim();
}

function percentEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/\+/g, "%20")
    .replace(/\*/g, "%2A")
    .replace(/%7E/g, "~");
}

/** 阿里云 RPC 签名（HMAC-SHA1，POST 表单） */
export function signAliyunRpc(
  method: "POST" | "GET",
  params: Record<string, string>,
  accessKeySecret: string
): string {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key] ?? "")}`)
    .join("&");
  const stringToSign = `${method}&${percentEncode("/")}&${percentEncode(canonical)}`;
  return crypto
    .createHmac("sha1", `${accessKeySecret}&`)
    .update(stringToSign)
    .digest("base64");
}

async function callAliyunRpc(
  action: string,
  bizParams: Record<string, string>
): Promise<Record<string, unknown>> {
  const accessKeyId = process.env.PNVS_ACCESS_KEY_ID ?? "";
  const accessKeySecret = process.env.PNVS_ACCESS_KEY_SECRET ?? "";
  if (!accessKeyId || !accessKeySecret) {
    throw new Error("短信服务未配置：缺少阿里云凭据");
  }
  const params: Record<string, string> = {
    AccessKeyId: accessKeyId,
    Action: action,
    Format: "JSON",
    RegionId: process.env.PNVS_REGION_ID ?? "cn-hangzhou",
    SignatureMethod: "HMAC-SHA1",
    SignatureNonce: crypto.randomUUID(),
    SignatureVersion: "1.0",
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    Version: PNVS_API_VERSION,
    ...bizParams,
  };
  params.Signature = signAliyunRpc("POST", params, accessKeySecret);
  const body = new URLSearchParams(params).toString();
  let res: Response;
  try {
    res = await fetch(pnvsEndpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error("短信服务网络异常，请稍后重试");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(
      typeof json.Message === "string" && json.Message ? json.Message : "短信服务调用失败"
    );
  }
  return json;
}

/** 真实 provider 派发：PNVS SendSmsVerifyCode（模板占位 ##code## 由阿里云生成验证码） */
async function dispatchRealSms(input: {
  phone: string;
  templateCode: string;
  provider: SmsProvider;
}): Promise<string> {
  if (input.provider !== "aliyun-pnvs") {
    throw new Error(`[sms] 不支持的短信通道 ${input.provider}`);
  }
  const signName = process.env.PNVS_SIGN_NAME ?? "";
  if (!signName) throw new Error("短信服务未配置：缺少 PNVS_SIGN_NAME");
  const biz: Record<string, string> = {
    PhoneNumber: input.phone,
    SignName: signName,
    TemplateCode: input.templateCode,
    TemplateParam: JSON.stringify({ code: "##code##", min: "5" }),
    CodeLength: "6",
    ValidTime: String(Math.round(SMS_CODE_TTL_MS / 1000)),
    Interval: String(Math.round(SMS_RESEND_INTERVAL_MS / 1000)),
    CodeType: "1",
  };
  const schemeName = process.env.PNVS_SCHEME_NAME ?? "";
  if (schemeName) biz.SchemeName = schemeName;
  const json = await callAliyunRpc("SendSmsVerifyCode", biz);
  if (json.Code !== "OK" || json.Success === false) {
    const msg = typeof json.Message === "string" && json.Message ? json.Message : "短信发送失败";
    throw new Error(`短信发送失败：${msg}`);
  }
  const model = json.Model as { BizId?: string; RequestId?: string } | undefined;
  const requestId =
    (typeof model?.BizId === "string" && model.BizId) ||
    (typeof model?.RequestId === "string" && model.RequestId) ||
    (typeof json.RequestId === "string" && json.RequestId) ||
    `pnvs-${crypto.randomUUID()}`;
  return requestId;
}

/** 真实 provider 核验：PNVS CheckSmsVerifyCode，返回 PASS/FAIL 或其他错误 */
async function verifyRealSms(input: {
  phone: string;
  code: string;
  provider: SmsProvider;
}): Promise<{ ok: true } | { ok: false; mismatch: boolean; error: string }> {
  if (input.provider !== "aliyun-pnvs") {
    return { ok: false, mismatch: false, error: `[sms] 不支持的短信通道 ${input.provider}` };
  }
  const biz: Record<string, string> = {
    PhoneNumber: input.phone,
    VerifyCode: input.code,
  };
  const schemeName = process.env.PNVS_SCHEME_NAME ?? "";
  if (schemeName) biz.SchemeName = schemeName;
  try {
    const json = await callAliyunRpc("CheckSmsVerifyCode", biz);
    if (json.Code !== "OK" || json.Success === false) {
      const msg = typeof json.Message === "string" && json.Message ? json.Message : "验证码核验失败";
      return { ok: false, mismatch: false, error: `验证码核验失败：${msg}` };
    }
    const model = json.Model as { VerifyResult?: string } | undefined;
    if (model?.VerifyResult === "PASS") return { ok: true };
    return { ok: false, mismatch: true, error: "验证码不正确，请重新输入" };
  } catch (e) {
    return {
      ok: false,
      mismatch: false,
      error: e instanceof Error ? e.message : "验证码核验失败，请稍后重试",
    };
  }
}

/** 核验验证码并一次性消费 */
export async function verifySmsCode(
  db: PrismaClient,
  input: { phone: string; code: string; purpose: SmsPurpose; invitationId?: string }
): Promise<VerifySmsResult> {
  const phone = normalizePhone(input.phone);
  const code = (input.code ?? "").trim();
  if (!phone || !code) return { ok: false, error: "请输入手机号和验证码" };

  const row = await db.smsCode.findFirst({
    where: { phone, purpose: input.purpose, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return { ok: false, error: "验证码已过期，请重新获取" };

  // FR-03：邀请激活必须校验激活手机号与邀请手机号一致
  if (input.invitationId && row.invitationId && row.invitationId !== input.invitationId) {
    return { ok: false, error: "请使用收到邀请的手机号完成验证" };
  }
  if (row.expiresAt.getTime() < Date.now()) {
    await db.smsCode.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
    return { ok: false, error: "验证码已过期，请重新获取" };
  }
  if (row.attempts >= SMS_CODE_MAX_ATTEMPTS) {
    await db.smsCode.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
    return { ok: false, error: "验证码错误次数过多，请重新获取" };
  }

  if (row.provider === "local-mock") {
    if (hashCode(code) !== row.codeHash) {
      await db.smsCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      return { ok: false, error: "验证码不正确，请重新输入" };
    }
  } else {
    const verified = await verifyRealSms({ phone, code, provider: row.provider as SmsProvider });
    if (!verified.ok) {
      if (verified.mismatch) {
        await db.smsCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      }
      return { ok: false, error: verified.error };
    }
  }

  const updated = await db.smsCode.updateMany({
    where: { id: row.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (updated.count !== 1) return { ok: false, error: "验证码已使用，请重新获取" };
  return { ok: true, requestId: row.requestId ?? undefined };
}
