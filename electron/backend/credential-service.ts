// 桌面离线凭据服务（FR-07 / D-10）：
// 使用 Electron safeStorage（Windows DPAPI / macOS Keychain）加密存储，
// 禁止明文 localStorage；本地库绑定 (userId, storeId) 持久化到 config.json。
// 「本机使用」签发流程：渲染层带云端 token 调用 cloud:issueOfflineCredential（桌面专属 IPC），
// 主进程向云端 cloud:getSession 复核账号/门店/成员状态后再镜像本地身份并签发本地会话。
import fs from "node:fs";
import path from "node:path";
import { ipcMain, safeStorage } from "electron";
import { getRuntime } from "./runtime";
import { Channel } from "@/lib/ipc/channels";
import { verifyBindingOnline, invalidateBindingCache } from "./binding-verify";
import {
  issueOfflineCredential,
  verifyOfflineCredential,
} from "@/lib/offline-credential";
import { bindLocalTenantToCloudStore, getLocalBinding } from "./local-bind";
import { prisma } from "@/lib/prisma";
import { UPGRADE_KEY_FILE, type LocalUpgradeTokenResult } from "@/lib/contract/tenant-import";

export { getLocalBinding };

type CloudSessionUser = {
  id: string;
  name: string;
  username?: string | null;
  phone?: string | null;
  storeId: string;
  stores?: Array<{ id: string; name: string; phone?: string | null }>;
};

/** 向云端 HTTP API 复核会话（账号停用 / 成员被移除后 cloud:getSession 会返回失败） */
async function fetchCloudSession(
  cloudToken: string,
  apiBaseUrl: string
): Promise<CloudSessionUser> {
  const base = apiBaseUrl.replace(/\/$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}/api/app/${encodeURIComponent(Channel.cloudGetSession)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cloudToken}`,
      },
      body: JSON.stringify({ args: {} }),
    });
  } catch {
    throw new Error("无法连接云端服务，请联网后重试");
  }
  const body = (await res.json().catch(() => ({}))) as {
    result?: { ok?: boolean; user?: CloudSessionUser; error?: string };
    error?: string;
  };
  if (!res.ok) throw new Error(body.error ?? "云端会话校验失败");
  if (!body.result?.ok || !body.result.user) {
    throw new Error(body.result?.error ?? "未登录或会话已过期，请重新登录");
  }
  return body.result.user;
}

/**
 * 选择「本机使用」：以云端会话为准签发离线凭据 + 绑定本地库租户 + 签发本地长期会话。
 * 渲染层调用时传入 cloudToken（桌面 IPC 的 ctx.token 是本地 token，此处不经本地鉴权，
 * 由 handler 自行向云端校验，避免未联网/未校验就拿到离线凭据）。
 */
export async function issueFromCloudSession(
  args: { cloudToken?: string } | undefined
): Promise<{ ok: boolean; error?: string; storeId?: string; localToken?: string }> {
  const cloudToken = (args?.cloudToken ?? "").trim();
  if (!cloudToken) return { ok: false, error: "未登录云端账号，请先登录" };
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, error: "系统安全存储不可用，无法启用本机模式" };
  }
  const config = getRuntime().config;
  const apiBaseUrl = (config.cloudApiUrl ?? "").trim();
  if (!apiBaseUrl) {
    return { ok: false, error: "未配置云端 API 地址，无法完成本机绑定" };
  }
  if (!config.secret) {
    return { ok: false, error: "缺少本机签名密钥，无法签发离线凭据" };
  }

  let cloudUser: CloudSessionUser;
  try {
    cloudUser = await fetchCloudSession(cloudToken, apiBaseUrl);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "云端会话校验失败" };
  }
  const store = cloudUser.stores?.find((s) => s.id === cloudUser.storeId);
  if (!store) {
    return { ok: false, error: "云端返回的门店信息异常，请联网重新校验" };
  }

  const cred = issueOfflineCredential(
    {
      userId: cloudUser.id,
      storeId: cloudUser.storeId,
      storeName: store.name,
      userName: cloudUser.name,
      phone: cloudUser.phone ?? null,
    },
    config.secret
  );

  const bound = await bindLocalTenantToCloudStore({
    userId: cloudUser.id,
    name: cloudUser.name,
    username: cloudUser.username,
    phone: cloudUser.phone,
    storeId: cloudUser.storeId,
    storeName: store.name,
    expiresAt: new Date(cred.expiresAt),
  });
  if (!bound.ok) return bound;

  try {
    fs.writeFileSync(credentialPath(), safeStorage.encryptString(JSON.stringify(cred)), {
      mode: 0o600,
    });
  } catch {
    return { ok: false, error: "离线凭据保存失败，请重试" };
  }

  const { setLocalTenantBinding } = await import("@/lib/tenant-db");
  setLocalTenantBinding(cred.storeId);

  // 绑定本机使用的同时签发「一键升级到联网版」设备凭据（失败不阻断本机使用，升级时回退身份验证）
  await persistUpgradeKey(cloudToken, apiBaseUrl, {
    userId: cloudUser.id,
    storeId: cloudUser.storeId,
    storeName: store.name,
  });

  return { ok: true, storeId: cred.storeId, localToken: bound.localToken };
}

const CREDENTIAL_FILE = "offline-credential.enc";
const CLOUD_SESSION_FILE = "cloud-session.enc";

function upgradeKeyPath(): string | null {
  const configFile = getRuntime().config.configFile;
  if (!configFile) return null;
  return path.join(path.dirname(configFile), UPGRADE_KEY_FILE);
}

/** 绑定本机使用时向云端申请升级设备凭据，明文经 safeStorage 加密落盘（与 config.json 同目录） */
async function persistUpgradeKey(
  cloudToken: string,
  apiBaseUrl: string,
  info: { userId: string; storeId: string; storeName: string }
): Promise<void> {
  try {
    const base = apiBaseUrl.replace(/\/$/, "");
    const res = await fetch(`${base}/api/app/${encodeURIComponent(Channel.cloudIssueUpgradeKey)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cloudToken}`,
      },
      body: JSON.stringify({ args: {} }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      result?: { ok?: boolean; key?: string };
    };
    if (!res.ok || !body.result?.ok || !body.result.key) return;
    const file = upgradeKeyPath();
    if (!file) return;
    fs.writeFileSync(
      file,
      safeStorage.encryptString(
        JSON.stringify({ key: body.result.key, ...info })
      ),
      { mode: 0o600 }
    );
  } catch {
    // 签发失败不阻断本机使用；一键迁移时会回退到云端身份验证
  }
}

/**
 * 本机模式「一键升级到联网版」：主进程用 safeStorage 中的设备凭据向云端换取 15 分钟短会话。
 * 明文设备凭据不出主进程；凭据缺失/失效返回 NO_KEY/REJECTED，由界面回退到登录验证。
 */
export async function acquireUpgradeToken(
  args: { targetStoreId?: string } | undefined
): Promise<LocalUpgradeTokenResult> {
  const targetStoreId = (args?.targetStoreId ?? "").trim();
  if (!targetStoreId) return { ok: false, code: "ERROR", error: "缺少目标门店" };
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, code: "NO_KEY", error: "系统安全存储不可用" };
  }
  const file = upgradeKeyPath();
  if (!file || !fs.existsSync(file)) {
    return { ok: false, code: "NO_KEY", error: "本机未保存升级凭据" };
  }
  let saved: { key?: string; storeId?: string };
  try {
    saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))) as {
      key?: string;
      storeId?: string;
    };
  } catch {
    return { ok: false, code: "NO_KEY", error: "升级凭据损坏" };
  }
  if (!saved.key || !saved.storeId) {
    return { ok: false, code: "NO_KEY", error: "升级凭据不完整" };
  }
  if (saved.storeId !== targetStoreId) {
    return { ok: false, code: "MISMATCH", error: "升级凭据与当前绑定门店不一致" };
  }
  const base = (getRuntime().config.cloudApiUrl ?? "").trim();
  if (!base) return { ok: false, code: "NO_CONFIG", error: "未配置云端 API 地址" };
  let res: Response;
  try {
    res = await fetch(
      `${base.replace(/\/$/, "")}/api/app/${encodeURIComponent(Channel.cloudExchangeUpgradeKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ args: { key: saved.key } }),
      }
    );
  } catch {
    return { ok: false, code: "NETWORK", error: "无法连接云端服务，请联网后重试" };
  }
  const body = (await res.json().catch(() => ({}))) as {
    result?: {
      ok?: boolean;
      error?: string;
      token?: string;
      storeId?: string;
      storeName?: string;
      expiresAt?: string;
    };
  };
  const r = body.result;
  if (res.ok && r && r.ok === false) {
    // 云端明确判定凭据失效/被吊销：清理本机文件，界面回退登录验证
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // ignore
    }
    return { ok: false, code: "REJECTED", error: r.error ?? "升级凭据已失效，请重新登录验证" };
  }
  if (!res.ok || !r?.ok || !r.token || !r.storeId || !r.storeName || !r.expiresAt) {
    return {
      ok: false,
      code: "ERROR",
      error: r?.error ?? `升级凭据换取会话失败（${res.status}）`,
    };
  }
  return {
    ok: true,
    token: r.token,
    storeId: r.storeId,
    storeName: r.storeName,
    expiresAt: r.expiresAt,
  };
}

function credentialPath(): string {
  const configFile = getRuntime().config.configFile;
  if (!configFile) throw new Error("本地配置路径未初始化");
  return path.join(path.dirname(configFile), CREDENTIAL_FILE);
}

function cloudSessionPath(): string {
  const configFile = getRuntime().config.configFile;
  if (!configFile) throw new Error("本地配置路径未初始化");
  return path.join(path.dirname(configFile), CLOUD_SESSION_FILE);
}

function secret(): string {
  return getRuntime().config.secret ?? "";
}

/** 清除本地凭据与绑定租户的本地会话（联网复核失败时调用） */
async function revokeLocalAccess(storeId: string): Promise<void> {
  invalidateBindingCache();
  try {
    fs.rmSync(credentialPath(), { force: true });
  } catch {
    // ignore
  }
  try {
    await prisma.session.deleteMany({ where: { storeId, mode: "LOCAL" } });
  } catch {
    // ignore
  }
}

/** 注册独立 IPC 信道（不走业务鉴权，与 win:* 同级） */
export function registerCredentialIpc(): void {
  ipcMain.handle("credential:status", () => ({
    ok: true,
    available: safeStorage.isEncryptionAvailable(),
    bound: getLocalBinding(),
  }));

  ipcMain.handle("credential:load", async () => {
    const file = credentialPath();
    if (!fs.existsSync(file)) return { ok: false, error: "未找到离线凭据" };
    if (!safeStorage.isEncryptionAvailable()) {
      return { ok: false, error: "系统安全存储不可用，请联网重新校验" };
    }
    try {
      const plain = safeStorage.decryptString(fs.readFileSync(file));
      const checked = verifyOfflineCredential(plain, secret());
      if (!checked.ok) return checked;
      const binding = getLocalBinding();
      if (binding && binding.storeId !== checked.credential.storeId) {
        return { ok: false, error: "本地库绑定租户与离线凭据不一致，请联网重新校验" };
      }
      // P2-7：在线时用绑定关系向云端复核（账号停用 / 成员被移除 → 清除凭据与会话并拒绝进入）；
      // 无法连接云端（离线）时回落到本地 HMAC 验签 + 有效期规则。
      const remote = await verifyBindingOnline({
        userId: checked.credential.userId,
        storeId: checked.credential.storeId,
      });
      if (remote.reachable && !remote.ok) {
        await revokeLocalAccess(checked.credential.storeId);
        return { ok: false, error: remote.error ?? "账号或成员状态已失效，请联网重新校验" };
      }
      return { ok: true, credential: checked.credential };
    } catch {
      return { ok: false, error: "离线凭据解密失败，请联网重新校验" };
    }
  });

  ipcMain.handle("credential:clear", () => {
    try {
      fs.rmSync(credentialPath(), { force: true });
      return { ok: true };
    } catch {
      return { ok: false, error: "清除离线凭据失败" };
    }
  });

  // ===== 桌面端云端会话持久化（FR-02 云端模式持久登录）=====
  // 仅保存云端会话 token，经 safeStorage 加密落盘；会话有效性仍由云端 cloud:getSession 复核。
  ipcMain.handle("cloud-session:save", (_event, input: { token?: string } | undefined) => {
    const token = typeof input?.token === "string" ? input.token.trim() : "";
    if (!token || token.length > 512) return { ok: false, error: "云端会话 token 无效" };
    if (!safeStorage.isEncryptionAvailable()) {
      return { ok: false, error: "系统安全存储不可用，无法保存云端登录状态" };
    }
    try {
      const encrypted = safeStorage.encryptString(
        JSON.stringify({ token, savedAt: new Date().toISOString() })
      );
      fs.writeFileSync(cloudSessionPath(), encrypted, { mode: 0o600 });
      return { ok: true };
    } catch {
      return { ok: false, error: "保存云端登录状态失败" };
    }
  });

  ipcMain.handle("cloud-session:load", () => {
    const file = cloudSessionPath();
    if (!fs.existsSync(file)) return { ok: false, error: "未找到云端登录状态" };
    if (!safeStorage.isEncryptionAvailable()) {
      return { ok: false, error: "系统安全存储不可用" };
    }
    try {
      const plain = safeStorage.decryptString(fs.readFileSync(file));
      const parsed = JSON.parse(plain) as { token?: unknown };
      if (typeof parsed.token !== "string" || !parsed.token) {
        return { ok: false, error: "云端登录状态已损坏" };
      }
      return { ok: true, token: parsed.token };
    } catch {
      return { ok: false, error: "云端登录状态解密失败" };
    }
  });

  ipcMain.handle("cloud-session:clear", () => {
    try {
      fs.rmSync(cloudSessionPath(), { force: true });
      return { ok: true };
    } catch {
      return { ok: false, error: "清除云端登录状态失败" };
    }
  });

  ipcMain.handle(
    "upgrade:token",
    (_event, input: { targetStoreId?: string } | undefined) =>
      acquireUpgradeToken(input ?? {})
  );
}
