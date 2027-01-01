// 多租户账号体系契约（渲染进程与主进程共享纯类型）
import type { SessionMode } from "./auth";

export type StoreSummary = {
  id: string;
  name: string;
  phone?: string | null;
};

export type CloudSessionUser = {
  id: string;
  name: string;
  username: string;
  image: string | null;
  phone: string | null;
  /** 服务端会话绑定的当前租户 */
  storeId: string;
  /** 当前用户 ACTIVE 成员关系对应的门店列表 */
  stores: StoreSummary[];
  mode: SessionMode;
};

export type SmsPurpose = "REGISTER" | "INVITE_ACCEPT" | "RESET_PASSWORD";

export type SendSmsCodeInput = {
  phone: string;
  purpose: SmsPurpose;
  invitationId?: string;
};

export type SendSmsCodeResult =
  | { ok: true; devCode?: string }
  | { ok: false; error: string };

export type CloudRegisterInput = {
  phone: string;
  code: string;
  password: string;
  name: string;
  storeName: string;
  /** 个人信息告知同意（必选 true） */
  agreement: boolean;
};

export type CloudSignInInput = {
  account: string;
  password: string;
};

export type CloudAuthResult =
  | { ok: true; token: string; user: CloudSessionUser }
  | {
      ok: false;
      error: string;
      /** 多店用户未选定门店：禁止访问业务数据 */
      needStoreSelect?: boolean;
      stores?: StoreSummary[];
      /** 仅用于 cloudSelectStore 的 10 分钟临时令牌，无法通过业务鉴权 */
      token?: string;
    };

export type SelectStoreInput = {
  token: string;
  storeId: string;
};

export type InvitationStatus = "VALID" | "EXPIRED" | "REVOKED" | "ACCEPTED" | "NOT_FOUND";

export type InvitationPreview =
  | {
      ok: true;
      inviteKey: string;
      storeName: string;
      inviterName: string;
      phoneMasked: string;
      status: InvitationStatus;
      /** 决定使用 PNVS 100001（未注册）或 100004（已注册） */
      userExists: boolean;
      /** 赠送签名名称，需在邀请页提示来源 */
      smsSignName?: string;
    }
  | { ok: false; error: string };

export type CreateInvitationInput = {
  phone: string;
  name?: string;
};

export type StoreInvitationItem = {
  id: string;
  inviteKey: string;
  phoneMasked: string;
  name: string | null;
  status: "VALID" | "EXPIRED" | "REVOKED" | "ACCEPTED";
  expiresAt: string;
  createdAt: string;
};

export type CreateInvitationResult =
  | { ok: true; inviteKey: string; expiresAt: string; phoneMasked: string }
  | { ok: false; error: string };

export type AcceptInvitationInput = {
  inviteKey: string;
  phone: string;
  code: string;
  name?: string;
  password?: string;
};

export type StoreMemberItem = {
  userId: string;
  name: string;
  phone: string | null;
  role: "OWNER";
  status: "ACTIVE" | "REMOVED";
  invitedAt: string | null;
  acceptedAt: string | null;
};

export type CreateStoreInput = {
  name: string;
  phone?: string;
};

export type SwitchStoreInput = {
  storeId: string;
};
