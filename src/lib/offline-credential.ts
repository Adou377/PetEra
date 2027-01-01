// 桌面单机模式离线凭据（FR-07 / D-09 / D-10）：
// 云端一次性签发绑定 (userId, storeId) 的长期凭据，经 Electron safeStorage 加密存储；
// 断网时本地 HMAC 验签 + 有效期校验，账号停用/被移除状态需联网复核。
import crypto from "node:crypto";

export const OFFLINE_CREDENTIAL_TTL_MS = 365 * 24 * 60 * 60 * 1000;

export type OfflineCredentialPayload = {
  userId: string;
  storeId: string;
  storeName: string;
  userName: string;
  phone: string | null;
  /** 签发时联网复核的账号与成员状态；停用/移除后联网启动必须重新校验 */
  active: boolean;
  memberActive: boolean;
  issuedAt: string;
  expiresAt: string;
};

export type OfflineCredential = OfflineCredentialPayload & {
  signature: string;
};

function signPayload(payload: OfflineCredentialPayload, secret: string): string {
  const body = JSON.stringify(payload);
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

/** 签发离线凭据（仅供联网注册/登录/选店成功后调用） */
export function issueOfflineCredential(
  input: Omit<OfflineCredentialPayload, "issuedAt" | "expiresAt" | "active" | "memberActive">,
  secret: string,
  now = new Date()
): OfflineCredential {
  if (!secret) throw new Error("缺少离线凭据签名密钥");
  const payload: OfflineCredentialPayload = {
    ...input,
    active: true,
    memberActive: true,
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + OFFLINE_CREDENTIAL_TTL_MS).toISOString(),
  };
  return { ...payload, signature: signPayload(payload, secret) };
}

/** 本地验签：签名错误、字段缺失、过期或签发时已停用一律拒绝 */
export function verifyOfflineCredential(
  raw: string | OfflineCredential | null,
  secret: string,
  now = new Date()
): { ok: true; credential: OfflineCredential } | { ok: false; error: string } {
  if (!secret) return { ok: false, error: "缺少离线凭据签名密钥" };
  let parsed: OfflineCredential;
  try {
    parsed = typeof raw === "string" ? (JSON.parse(raw) as OfflineCredential) : raw!;
  } catch {
    return { ok: false, error: "离线凭据损坏，请联网重新校验" };
  }
  if (!parsed || !parsed.userId || !parsed.storeId || !parsed.signature || !parsed.expiresAt) {
    return { ok: false, error: "离线凭据无效，请联网重新校验" };
  }
  const { signature, ...payload } = parsed;
  const expected = signPayload(payload as OfflineCredentialPayload, secret);
  const a = Buffer.from(signature, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: "离线凭据验签失败，请联网重新校验" };
  }
  if (parsed.active === false || parsed.memberActive === false) {
    return { ok: false, error: "账号已停用或已被移除，请联网重新校验" };
  }
  if (new Date(parsed.expiresAt).getTime() < now.getTime()) {
    return { ok: false, error: "离线凭据已过期，请联网重新校验" };
  }
  return { ok: true, credential: parsed };
}
