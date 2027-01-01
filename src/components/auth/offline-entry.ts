// 桌面端「离线凭据进入本机数据」共用逻辑：/start 与本机入口 /login 复用。
import { getSessionToken } from "@/lib/ipc/client";
import { loadLocalCredential } from "@/lib/credential-client";

export type OfflineCredentialInfo = {
  userId: string;
  storeId: string;
  storeName: string;
  userName: string;
  phone: string | null;
};

export type EnterLocalFromCredential = (
  cred: OfflineCredentialInfo,
  localToken: string
) => void;

/** 重新读取离线凭据并校验本地会话，返回可交给 enterLocalFromCredential 的数据 */
export async function loadOfflineEntry(): Promise<
  | { ok: true; credential: OfflineCredentialInfo; localToken: string }
  | { ok: false; error: string }
> {
  const loaded = await loadLocalCredential();
  if (!loaded.ok || !loaded.credential) {
    return { ok: false, error: loaded.error ?? "离线凭据已失效，请联网重新校验" };
  }
  const localToken = getSessionToken();
  if (!localToken) {
    return { ok: false, error: "本机会话缺失，请联网重新校验" };
  }
  return { ok: true, credential: loaded.credential, localToken };
}
