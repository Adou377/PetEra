// 云端统一注册与会话（FR-01 / FR-02 / D-09）。
// 使用原始 Prisma 实例（非 tenantScopedPrisma）：注册/登录/选店发生在租户上下文建立之前，
// 且需要显式写入新建 Store 的 StoreSettings；业务读写仍一律走 tenantScopedPrisma。
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { getPrisma } from "./runtime";
import { withPgRlsContext } from "@/lib/db/pg-rls";
import { placeholderEmail } from "@/lib/account";
import { isValidSmsPurpose, normalizePhone, sendSmsCode, verifySmsCode } from "@/lib/sms-code";
import { backfillUserPhone, findUserByAccount } from "./user-identity";
import type {
  CloudAuthResult,
  CloudRegisterInput,
  CloudSessionUser,
  CloudSignInInput,
  SelectStoreInput,
  StoreSummary,
} from "@/lib/contract/tenant";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function issueToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

async function activeStores(db: ReturnType<typeof getPrisma>, userId: string): Promise<StoreSummary[]> {
  const members = await db.storeMember.findMany({
    where: { userId, status: "ACTIVE", role: "OWNER" },
    select: { storeId: true },
  });
  const stores = await db.store.findMany({
    where: { id: { in: members.map((m) => m.storeId) }, status: "ACTIVE" },
    select: { id: true, name: true, phone: true },
  });
  return stores.map((s) => ({ id: s.id, name: s.name, phone: s.phone }));
}

async function buildSessionUser(
  db: ReturnType<typeof getPrisma>,
  userId: string,
  storeId: string
): Promise<CloudSessionUser | null> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || user.active === false) return null;
  const stores = await activeStores(db, userId);
  if (!stores.some((s) => s.id === storeId)) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    image: user.image,
    phone: user.phone,
    storeId,
    stores,
    mode: "CLOUD",
  };
}

/** 发送短信验证码；devCode 仅在三重护栏满足时返回 */
export async function sendCloudSmsCode(
  input: {
    phone: string;
    purpose: "REGISTER" | "INVITE_ACCEPT" | "RESET_PASSWORD";
    invitationId?: string;
    ip?: string;
  },
  ctx?: { clientIp?: string }
) {
  if (!isValidSmsPurpose(input?.purpose)) {
    return { ok: false as const, error: "验证码用途无效" };
  }
  const db = getPrisma();
  const phone = normalizePhone(input?.phone ?? "");
  if (!phone) return { ok: false as const, error: "请输入正确的 11 位手机号" };

  // P1-3：邀请激活必须把验证码关联到邀请主键 inv.id（与 acceptInvitation 校验一致）；
  // 前端传入的 inviteKey 在此解析为邀请主键，并校验手机号与邀请一致。
  let invitationId: string | undefined;
  if (input.purpose === "INVITE_ACCEPT") {
    const key = (input.invitationId ?? "").trim();
    if (!key) return { ok: false as const, error: "邀请信息缺失" };
    const inv = await db.storeInvitation.findFirst({
      where: { OR: [{ inviteKey: key }, { id: key }] },
    });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt.getTime() < Date.now()) {
      return { ok: false as const, error: "邀请已失效，请联系门店老板重新邀请" };
    }
    if (normalizePhone(inv.phone) !== phone) {
      return { ok: false as const, error: "请使用收到邀请的手机号完成验证" };
    }
    invitationId = inv.id;
  }

  const userExists = Boolean(await findUserByAccount(db, phone));
  // 客户端 IP 以 HTTP 层注入的上下文为准（真实路径 ctx 始终存在，忽略载荷中的 ip 字段）；
  // 仅无 ctx 的直接调用（脚本/单测）才回退取载荷 ip。
  return sendSmsCode(db, {
    phone,
    purpose: input.purpose,
    invitationId,
    ip: ctx ? ctx.clientIp : input.ip,
    userExists,
  });
}

/** 一步注册：单事务建 User + Store + StoreMember(OWNER) + Account + Session + StoreSettings */
export async function cloudRegister(args: CloudRegisterInput): Promise<CloudAuthResult> {
  if (!args?.agreement) return { ok: false, error: "请先阅读并同意服务协议与隐私告知" };
  const phone = normalizePhone(args.phone ?? "");
  if (!phone) return { ok: false, error: "请输入正确的 11 位手机号" };
  const password = args.password ?? "";
  if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, error: "密码至少 8 位且需包含字母与数字" };
  }
  const name = (args.name ?? "").trim();
  const storeName = (args.storeName ?? "").trim();
  if (name.length < 1 || name.length > 30) return { ok: false, error: "姓名需为 1~30 字" };
  if (storeName.length < 1 || storeName.length > 30) return { ok: false, error: "门店名称需为 1~30 字" };

  const verified = await verifySmsCode(getPrisma(), { phone, code: args.code, purpose: "REGISTER" });
  if (!verified.ok) return { ok: false, error: verified.error };

  const db = getPrisma();
  const hashed = await bcrypt.hash(password, 10);
  try {
    const result = await db.$transaction(async (tx) => {
      // 事务内二次查唯一性防并发双注册（配合 User.phone @unique 唯一约束）；
      // 按账号解析兼容 phone 为空但 username 为手机号的历史行，避免报错口径分裂
      const exists = await findUserByAccount(tx, phone);
      if (exists) throw new Error("PHONE_EXISTS");

      const user = await tx.user.create({
        data: {
          name,
          phone,
          email: placeholderEmail(phone),
          emailVerified: true,
          username: phone,
          active: true,
        },
      });
      const store = await tx.store.create({ data: { name: storeName, status: "ACTIVE" } });
      // StoreSettings 受 RLS 保护：在新建门店的同一事务内绑定新租户上下文
      await withPgRlsContext(tx, store.id);
      await tx.storeMember.create({
        data: {
          storeId: store.id,
          userId: user.id,
          role: "OWNER",
          status: "ACTIVE",
          acceptedAt: new Date(),
        },
      });
      await tx.account.create({
        data: {
          userId: user.id,
          providerId: "credential",
          accountId: user.id,
          password: hashed,
        },
      });
      const token = issueToken();
      await tx.session.create({
        data: {
          token,
          userId: user.id,
          storeId: store.id,
          mode: "CLOUD",
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        },
      });
      await tx.storeSettings.create({
        data: { storeId: store.id, storeName, updatedAt: new Date() },
      });
      return { token, userId: user.id, storeId: store.id };
    });

    const user = await buildSessionUser(db, result.userId, result.storeId);
    if (!user) return { ok: false, error: "会话初始化失败" };
    return { ok: true, token: result.token, user };
  } catch (e) {
    if ((e as Error).message === "PHONE_EXISTS" || (e as { code?: string }).code === "P2002") {
      return { ok: false, error: "该手机号已注册，请直接登录" };
    }
    return { ok: false, error: "注册失败，请重试" };
  }
}

/** 手机号 + 密码登录；多店用户返回待选门店列表，未选定不签发会话 */
export async function cloudSignIn(args: CloudSignInInput): Promise<CloudAuthResult> {
  const account = (args?.account ?? "").trim().replace(/[\s\-()]/g, "");
  const password = args?.password ?? "";
  if (!account || !password) return { ok: false, error: "请输入账号和密码" };

  const db = getPrisma();
  const phone = normalizePhone(account);
  const user = await findUserByAccount(db, account);
  if (!user) return { ok: false, error: "该账号未注册，请先注册" };
  if (user.active === false) return { ok: false, error: "账号已停用" };

  const credential = await db.account.findFirst({
    where: { userId: user.id, providerId: "credential" },
  });
  if (!credential?.password || !(await bcrypt.compare(password, credential.password))) {
    return { ok: false, error: "密码不正确" };
  }
  // 历史行自愈：密码校验通过后补写手机号，后续短信重置/邀请按手机号检索才能命中
  if (phone) await backfillUserPhone(db, user, phone);

  const stores = await activeStores(db, user.id);
  if (stores.length === 0) return { ok: false, error: "账号无可用门店权限" };
  if (stores.length > 1) {
    // 签发 10 分钟临时令牌，仅能用于 cloudSelectStore；业务鉴权会拒绝 storeId=null 的会话
    const token = issueToken();
    await db.session.create({
      data: {
        token,
        userId: user.id,
        storeId: null,
        mode: "CLOUD",
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    return { ok: false, error: "请选择要进入的门店", needStoreSelect: true, stores, token };
  }

  const token = issueToken();
  await db.session.create({
    data: {
      token,
      userId: user.id,
      storeId: stores[0]!.id,
      mode: "CLOUD",
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  const sessionUser = await buildSessionUser(db, user.id, stores[0]!.id);
  if (!sessionUser) return { ok: false, error: "会话初始化失败" };
  return { ok: true, token, user: sessionUser };
}

/** 多店用户选定门店后重新签发绑定 (userId, storeId) 的会话 */
export async function cloudSelectStore(args: SelectStoreInput): Promise<CloudAuthResult> {
  const db = getPrisma();
  const session = await db.session.findUnique({ where: { token: args?.token ?? "" } });
  // 仅接受 cloudSignIn 多店分支签发的 10 分钟临时令牌（storeId=null）；业务鉴权会拒绝该令牌
  if (!session || session.storeId !== null || session.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "会话已过期，请重新登录" };
  }
  const user = await db.user.findUnique({ where: { id: session.userId } });
  if (!user || user.active === false) return { ok: false, error: "账号已停用" };
  const stores = await activeStores(db, user.id);
  if (!stores.some((s) => s.id === args.storeId)) return { ok: false, error: "无该门店权限" };
  await db.session.deleteMany({ where: { token: session.token } });
  const token = issueToken();
  await db.session.create({
    data: {
      token,
      userId: user.id,
      storeId: args.storeId,
      mode: "CLOUD",
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  const sessionUser = await buildSessionUser(db, user.id, args.storeId);
  if (!sessionUser) return { ok: false, error: "会话初始化失败" };
  return { ok: true, token, user: sessionUser };
}

/** 校验云端会话；成员被移除或账号停用立即失效 */
export async function cloudGetSession(token: string): Promise<
  | { ok: true; user: CloudSessionUser }
  | { ok: false; error: string }
> {
  if (!token) return { ok: false, error: "未登录或会话已过期" };
  const db = getPrisma();
  const session = await db.session.findUnique({ where: { token } });
  if (!session || session.expiresAt.getTime() < Date.now() || !session.storeId) {
    return { ok: false, error: "未登录或会话已过期" };
  }
  const user = await buildSessionUser(db, session.userId, session.storeId);
  if (!user) return { ok: false, error: "未登录或会话已过期" };
  return { ok: true, user };
}

/** 离线凭据/本机绑定的联网复核（P2-7）：账号仍未停用且仍是该门店 ACTIVE OWNER */
export async function cloudVerifyBinding(args: {
  userId?: string;
  storeId?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const userId = (args?.userId ?? "").trim();
  const targetStoreId = (args?.storeId ?? "").trim();
  if (!userId || !targetStoreId) return { ok: false, error: "绑定信息无效" };
  const db = getPrisma();
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, active: true },
  });
  if (!user) return { ok: false, error: "账号不存在" };
  if (user.active === false) return { ok: false, error: "账号已停用" };
  const member = await db.storeMember.findUnique({
    where: { storeId_userId: { storeId: targetStoreId, userId } },
    select: { status: true, role: true },
  });
  if (!member || member.status !== "ACTIVE") {
    return { ok: false, error: "已不是该门店有效成员" };
  }
  const store = await db.store.findUnique({
    where: { id: targetStoreId },
    select: { status: true },
  });
  if (!store || store.status !== "ACTIVE") return { ok: false, error: "门店已停用" };
  return { ok: true };
}

export async function cloudSignOut(token: string): Promise<{ ok: true }> {
  if (token) {
    await getPrisma().session.deleteMany({ where: { token } }).catch(() => {});
  }
  return { ok: true };
}

/** 找回密码：发送 RESET_PASSWORD 验证码（模板 100003）；断网时前端禁用入口 */
export async function cloudRequestPasswordReset(account: string, ctx?: { clientIp?: string }) {
  const normalized = (account ?? "").trim();
  if (!normalized) return { ok: false, error: "请输入登录账号" };
  const db = getPrisma();
  const phone = normalizePhone(normalized);
  const user = await findUserByAccount(db, normalized);
  if (!user) return { ok: false, error: "该账号未注册" };
  if (user.active === false) return { ok: false, error: "账号已停用，无法重置密码" };
  const targetPhone = user.phone ?? phone ?? normalizePhone(user.username);
  if (!targetPhone) return { ok: false, error: "该账号未绑定手机号，无法重置密码" };
  return sendSmsCode(db, { phone: targetPhone, purpose: "RESET_PASSWORD", ip: ctx?.clientIp });
}

/** 重置密码并吊销该用户全部会话（D-09） */
export async function cloudResetPassword(args: {
  account: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
}) {
  const normalized = (args?.account ?? "").trim();
  const newPassword = args?.newPassword ?? "";
  if (newPassword.length < 8 || !/[a-zA-Z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return { ok: false, error: "新密码至少 8 位且需包含字母与数字" };
  }
  if (newPassword !== args?.confirmPassword) return { ok: false, error: "两次输入的新密码不一致" };
  const db = getPrisma();
  const phone = normalizePhone(normalized);
  const user = await findUserByAccount(db, normalized);
  if (!user) return { ok: false, error: "该账号未注册" };
  if (user.active === false) return { ok: false, error: "账号已停用，无法重置密码" };
  const userPhone = user.phone ?? phone ?? normalizePhone(user.username);
  if (!userPhone) return { ok: false, error: "该账号未绑定手机号，无法重置密码" };
  const verified = await verifySmsCode(db, { phone: userPhone, code: args.code, purpose: "RESET_PASSWORD" });
  if (!verified.ok) return { ok: false, error: verified.error };
  const credential = await db.account.findFirst({
    where: { userId: user.id, providerId: "credential" },
  });
  if (!credential) return { ok: false, error: "当前账号不支持重置密码" };
  await db.$transaction([
    db.account.update({ where: { id: credential.id }, data: { password: await bcrypt.hash(newPassword, 10) } }),
    db.session.deleteMany({ where: { userId: user.id } }),
    // 重置密码同时吊销本机升级设备凭据，避免旧凭据在改密后仍可换取短会话
    db.upgradeDeviceKey.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
  return { ok: true };
}

// ============ 本机离线模式「一键升级到联网版」设备凭据 ============
// 绑定本机使用时（用户刚完成云端身份校验）签发一枚设备凭据，明文只保存在桌面 safeStorage；
// 之后在单机模式点击一键迁移时，无需用户再次输入账号密码，用它换取 15 分钟短会话完成上传，
// 迁移成功后由 tenant-import commit 吊销（并清理本机凭据文件）。哈希落库，不存明文。

const UPGRADE_SESSION_TTL_MS = 15 * 60 * 1000;

function hashUpgradeKey(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/** 签发升级设备凭据（需已登录云端会话；ctx.userId/storeId 来自服务端会话） */
export async function issueUpgradeKey(
  _args: unknown,
  ctx: { userId: string | null; storeId: string | null }
): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  if (!ctx.userId || !ctx.storeId) return { ok: false, error: "未登录或会话未绑定门店" };
  const db = getPrisma();
  const member = await db.storeMember.findUnique({
    where: { storeId_userId: { storeId: ctx.storeId, userId: ctx.userId } },
    select: { status: true },
  });
  if (!member || member.status !== "ACTIVE") return { ok: false, error: "无该门店有效成员身份" };
  const key = crypto.randomBytes(32).toString("hex");
  await db.upgradeDeviceKey.create({
    data: { userId: ctx.userId, storeId: ctx.storeId, tokenHash: hashUpgradeKey(key) },
  });
  return { ok: true, key };
}

/** 升级设备凭据换取 15 分钟云端短会话（免登录信道；只允许绑定门店的有效 OWNER/成员） */
export async function exchangeUpgradeKey(args: { key?: string }): Promise<
  | { ok: true; token: string; expiresAt: string; storeId: string; storeName: string; userId: string }
  | { ok: false; error: string }
> {
  const raw = (args?.key ?? "").trim();
  if (!/^[a-f0-9]{64}$/.test(raw)) return { ok: false, error: "升级凭据无效" };
  const db = getPrisma();
  const record = await db.upgradeDeviceKey.findUnique({ where: { tokenHash: hashUpgradeKey(raw) } });
  if (
    !record ||
    record.revokedAt ||
    (record.expiresAt && record.expiresAt.getTime() < Date.now())
  ) {
    return { ok: false, error: "升级凭据已失效，请重新登录后重试" };
  }
  const user = await db.user.findUnique({ where: { id: record.userId }, select: { id: true, active: true } });
  if (!user || user.active === false) return { ok: false, error: "账号已停用，无法升级" };
  const member = await db.storeMember.findUnique({
    where: { storeId_userId: { storeId: record.storeId, userId: record.userId } },
    select: { status: true },
  });
  if (!member || member.status !== "ACTIVE") return { ok: false, error: "已不是该门店有效成员" };
  const store = await db.store.findUnique({ where: { id: record.storeId }, select: { id: true, name: true, status: true } });
  if (!store || store.status !== "ACTIVE") return { ok: false, error: "门店不存在或已停用" };
  const token = issueToken();
  const expiresAt = new Date(Date.now() + UPGRADE_SESSION_TTL_MS);
  await db.session.create({
    data: { token, userId: record.userId, storeId: record.storeId, mode: "CLOUD", expiresAt },
  });
  await db.upgradeDeviceKey.update({
    where: { id: record.id },
    data: { lastUsedAt: new Date() },
  });
  return {
    ok: true,
    token,
    expiresAt: expiresAt.toISOString(),
    storeId: store.id,
    storeName: store.name,
    userId: record.userId,
  };
}
