// 多老板邀请与多门店管理（FR-03 / FR-04 / FR-05 / FR-06）。
// 租户管理类表（Store / StoreMember / StoreInvitation / AuditLog）与会话初始化使用原始 Prisma，
// 所有查询显式带 storeId 或从服务端会话 ctx 解析；业务读写一律走 tenantScopedPrisma。
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "./runtime";
import { withPgRlsContext } from "@/lib/db/pg-rls";
import { placeholderEmail } from "@/lib/account";
import { normalizePhone, sendSmsCode, verifySmsCode } from "@/lib/sms-code";
import { backfillUserPhone, findUserByAccount } from "./user-identity";
import type { Ctx } from "../src/ipc";
import type {
  AcceptInvitationInput,
  CloudSessionUser,
  CreateInvitationInput,
  CreateInvitationResult,
  CreateStoreInput,
  InvitationPreview,
  InvitationStatus,
  StoreInvitationItem,
  StoreMemberItem,
  StoreSummary,
  SwitchStoreInput,
} from "@/lib/contract/tenant";
import { maskPhone } from "@/lib/format";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const INVITATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function issueToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

function requireCtxStoreId(ctx: Ctx): string {
  if (!ctx.storeId) throw new Error("缺少租户上下文：请重新登录");
  return ctx.storeId;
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

async function audit(
  db: Prisma.TransactionClient,
  storeId: string,
  actorUserId: string,
  action: string,
  target: string,
  detail?: Prisma.InputJsonValue
): Promise<void> {
  await db.auditLog.create({
    data: { storeId, actorUserId, action, target, detail },
  });
}

/** 创建邀请（邀请阶段不发验证码，由老板担保受邀对象；30 天有效） */
export async function createInvitation(
  args: CreateInvitationInput,
  ctx: Ctx
): Promise<CreateInvitationResult> {
  const storeId = requireCtxStoreId(ctx);
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const phone = normalizePhone(args?.phone ?? "");
  if (!phone) return { ok: false, error: "请输入正确的 11 位手机号" };
  const name = (args?.name ?? "").trim() || null;
  if (name && name.length > 30) return { ok: false, error: "姓名最长 30 字" };

  const db = getPrisma();
  // 已是本店 ACTIVE OWNER 拒绝
  const user = await findUserByAccount(db, phone);
  if (user) {
    const existing = await db.storeMember.findUnique({
      where: { storeId_userId: { storeId, userId: user.id } },
    });
    if (existing?.status === "ACTIVE") return { ok: false, error: "该手机号已是本店老板" };
  }

  // 同店同手机号不可重复存在有效邀请
  const now = new Date();
  const activeInvite = await db.storeInvitation.findFirst({
    where: { storeId, phone, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
  });
  if (activeInvite) return { ok: false, error: "该手机号已有有效邀请，请等待接受或先撤销" };

  const inviteKey = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
  await db.$transaction(async (tx) => {
    await tx.storeInvitation.create({
      data: { storeId, phone, name, inviterId: ctx.userId!, inviteKey, expiresAt },
    });
    await audit(tx, storeId, ctx.userId!, "INVITATION_CREATE", phone, { inviteKey });
  });
  return { ok: true, inviteKey, expiresAt: expiresAt.toISOString(), phoneMasked: maskPhone(phone) };
}

/** 免登录查看邀请信息（不含完整手机号，供邀请落地页展示） */
export async function getInvitationPreview(
  args: { inviteKey?: string },
  _ctx: Ctx
): Promise<InvitationPreview> {
  const inviteKey = (args?.inviteKey ?? "").trim();
  if (!inviteKey) return { ok: false, error: "邀请链接无效" };
  const db = getPrisma();
  const inv = await db.storeInvitation.findUnique({ where: { inviteKey } });
  if (!inv) return { ok: false, error: "邀请已失效，请联系门店老板重新邀请" };
  let status: InvitationStatus = "VALID";
  if (inv.acceptedAt) status = "ACCEPTED";
  else if (inv.revokedAt) status = "REVOKED";
  else if (inv.expiresAt.getTime() < Date.now()) status = "EXPIRED";

  const [store, inviter, user] = await Promise.all([
    db.store.findUnique({ where: { id: inv.storeId }, select: { name: true } }),
    db.user.findUnique({ where: { id: inv.inviterId }, select: { name: true } }),
    findUserByAccount(db, inv.phone),
  ]);
  return {
    ok: true,
    inviteKey,
    storeName: store?.name ?? "未知门店",
    inviterName: inviter?.name ?? "门店老板",
    phoneMasked: maskPhone(inv.phone),
    status,
    userExists: Boolean(user),
    smsSignName: process.env.PNVS_SIGN_NAME || undefined,
  };
}

/** 激活阶段必须短信验证码，且手机号 == 邀请手机号（FR-03 / D-11） */
export async function acceptInvitation(
  args: AcceptInvitationInput,
  _ctx: Ctx
): Promise<
  | { ok: true; token: string; user: CloudSessionUser }
  | { ok: false; error: string }
> {
  const db = getPrisma();
  const inv = await db.storeInvitation.findUnique({ where: { inviteKey: args?.inviteKey ?? "" } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "邀请已失效，请联系门店老板重新邀请" };
  }
  const phone = normalizePhone(args.phone ?? "");
  if (phone !== inv.phone) {
    return { ok: false, error: "请使用收到邀请的手机号完成验证" };
  }
  const verified = await verifySmsCode(db, {
    phone,
    code: args.code,
    purpose: "INVITE_ACCEPT",
    invitationId: inv.id,
  });
  if (!verified.ok) return { ok: false, error: verified.error };

  const existingUser = await findUserByAccount(db, phone);
  if (!existingUser) {
    const password = args.password ?? "";
    const name = (args.name ?? inv.name ?? "").trim();
    if (name.length < 1 || name.length > 30) return { ok: false, error: "姓名需为 1~30 字" };
    if (password.length < 8 || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
      return { ok: false, error: "密码至少 8 位且需包含字母与数字" };
    }
  }

  // 历史行（phone 为空、username 为手机号）首次通过邀请激活时补写手机号
  if (existingUser) await backfillUserPhone(db, existingUser, phone);

  try {
    const result = await db.$transaction(async (tx) => {
      let userId: string;
      if (existingUser) {
        userId = existingUser.id;
      } else {
        const user = await tx.user.create({
          data: {
            name: (args.name ?? inv.name ?? "").trim(),
            phone,
            email: placeholderEmail(phone),
            emailVerified: true,
            username: phone,
            active: true,
          },
        });
        await tx.account.create({
          data: {
            userId: user.id,
            providerId: "credential",
            accountId: user.id,
            password: await bcrypt.hash(args.password!, 10),
          },
        });
        userId = user.id;
      }
      const existingMember = await tx.storeMember.findUnique({
        where: { storeId_userId: { storeId: inv.storeId, userId } },
      });
      if (existingMember?.status === "ACTIVE") throw new Error("ALREADY_OWNER");
      if (existingMember) {
        await tx.storeMember.update({
          where: { id: existingMember.id },
          data: { status: "ACTIVE", acceptedAt: new Date(), invitedAt: inv.createdAt },
        });
      } else {
        await tx.storeMember.create({
          data: {
            storeId: inv.storeId,
            userId,
            role: "OWNER",
            status: "ACTIVE",
            invitedAt: inv.createdAt,
            acceptedAt: new Date(),
          },
        });
      }
      const updated = await tx.storeInvitation.updateMany({
        where: { id: inv.id, acceptedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (updated.count !== 1) throw new Error("INVITE_ACCEPTED");
      const token = issueToken();
      await tx.session.create({
        data: {
          token,
          userId,
          storeId: inv.storeId,
          mode: "CLOUD",
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        },
      });
      await audit(tx, inv.storeId, userId, "INVITATION_ACCEPT", phone, { inviteKey: inv.inviteKey });
      return { token, userId };
    });

    const user = await buildSessionUser(db, result.userId, inv.storeId);
    if (!user) return { ok: false, error: "会话初始化失败" };
    return { ok: true, token: result.token, user };
  } catch (e) {
    if ((e as Error).message === "ALREADY_OWNER") return { ok: false, error: "该手机号已是本店老板" };
    if ((e as Error).message === "INVITE_ACCEPTED") return { ok: false, error: "邀请已失效，请联系门店老板重新邀请" };
    return { ok: false, error: "接受邀请失败，请重试" };
  }
}

/** 本店成员列表 */
export async function listMembers(_args: unknown, ctx: Ctx): Promise<StoreMemberItem[]> {
  const storeId = requireCtxStoreId(ctx);
  const db = getPrisma();
  const rows = await db.storeMember.findMany({
    where: { storeId, role: "OWNER", status: "ACTIVE" },
    orderBy: { acceptedAt: "asc" },
  });
  const users = await db.user.findMany({
    where: { id: { in: rows.map((r) => r.userId) } },
    select: { id: true, name: true, phone: true },
  });
  const userMap = new Map(users.map((u) => [u.id, u]));
  return rows.map((r) => ({
    userId: r.userId,
    name: userMap.get(r.userId)?.name ?? "未知",
    phone: userMap.get(r.userId)?.phone ?? null,
    role: "OWNER" as const,
    status: r.status as "ACTIVE" | "REMOVED",
    invitedAt: r.invitedAt?.toISOString() ?? null,
    acceptedAt: r.acceptedAt?.toISOString() ?? null,
  }));
}

/** 待接受的邀请列表（P2-8）：仅返回本店当前有效邀请，供设置页再次查看链接或撤销 */
export async function listInvitations(
  _args: unknown,
  ctx: Ctx
): Promise<StoreInvitationItem[]> {
  const storeId = requireCtxStoreId(ctx);
  const db = getPrisma();
  const rows = await db.storeInvitation.findMany({
    where: {
      storeId,
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return rows.map((r) => ({
    id: r.id,
    inviteKey: r.inviteKey,
    phoneMasked: maskPhone(r.phone),
    name: r.name,
    status: "VALID" as const,
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  }));
}

/** 撤销有效邀请（P2-8）：写 revokedAt 并记审计，撤销后同手机号可重新邀请 */
export async function revokeInvitation(
  args: { id?: string; inviteKey?: string },
  ctx: Ctx
): Promise<{ ok: true } | { ok: false; error: string }> {
  const storeId = requireCtxStoreId(ctx);
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const id = (args?.id ?? "").trim();
  const inviteKey = (args?.inviteKey ?? "").trim();
  if (!id && !inviteKey) return { ok: false, error: "缺少邀请标识" };
  const db = getPrisma();
  const result = await db.$transaction(async (tx) => {
    const inv = await tx.storeInvitation.findFirst({
      where: id ? { id, storeId } : { inviteKey, storeId },
    });
    if (!inv) return "NOT_FOUND" as const;
    if (inv.acceptedAt) return "ACCEPTED" as const;
    if (inv.revokedAt) return "REVOKED" as const;
    if (inv.expiresAt.getTime() < Date.now()) return "EXPIRED" as const;
    const updated = await tx.storeInvitation.updateMany({
      where: { id: inv.id, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (updated.count !== 1) return "CONFLICT" as const;
    await audit(tx, storeId, ctx.userId!, "INVITATION_REVOKE", inv.phone, { inviteKey: inv.inviteKey });
    return "OK" as const;
  });
  if (result === "NOT_FOUND") return { ok: false, error: "邀请不存在" };
  if (result === "ACCEPTED") return { ok: false, error: "该邀请已被接受，无法撤销" };
  if (result === "REVOKED") return { ok: false, error: "该邀请已撤销" };
  if (result === "EXPIRED") return { ok: false, error: "该邀请已过期" };
  if (result === "CONFLICT") return { ok: false, error: "邀请状态已变化，请刷新后重试" };
  return { ok: true };
}

/** 移除本店其他 OWNER：软删 + 吊销本店会话 + 最后一名 OWNER 保护（FR-04） */
export async function removeMember(
  args: { userId?: string },
  ctx: Ctx
): Promise<{ ok: true } | { ok: false; error: string }> {
  const storeId = requireCtxStoreId(ctx);
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const targetUserId = args?.userId ?? "";
  if (!targetUserId) return { ok: false, error: "请选择要移除的成员" };

  const db = getPrisma();
  const result = await db.$transaction(async (tx) => {
    const activeCount = await tx.storeMember.count({ where: { storeId, status: "ACTIVE", role: "OWNER" } });
    if (activeCount <= 1) return "LAST_OWNER" as const;
    // P3-15：禁止移除自己，避免当前会话立即失效（最后一名老板保护优先）
    if (targetUserId === ctx.userId) return "SELF" as const;
    const target = await tx.storeMember.findUnique({
      where: { storeId_userId: { storeId, userId: targetUserId } },
    });
    if (!target || target.status !== "ACTIVE") return "NOT_FOUND" as const;
    await tx.storeMember.update({ where: { id: target.id }, data: { status: "REMOVED" } });
    // 只吊销该用户在本店的会话，不影响其在其他门店的权限
    await tx.session.deleteMany({ where: { userId: targetUserId, storeId } });
    await audit(tx, storeId, ctx.userId!, "MEMBER_REMOVE", targetUserId);
    return "OK" as const;
  });

  if (result === "LAST_OWNER") return { ok: false, error: "门店必须至少保留一名老板" };
  if (result === "SELF") return { ok: false, error: "不能移除当前登录的老板本人" };
  if (result === "NOT_FOUND") return { ok: false, error: "该成员不存在或已移除" };
  return { ok: true };
}

/** 新建门店：同事务建 Store + OWNER + StoreSettings + 新会话（FR-05） */
export async function createStore(
  args: CreateStoreInput,
  ctx: Ctx
): Promise<{ ok: true; token: string; user: CloudSessionUser } | { ok: false; error: string }> {
  if (!ctx.userId) return { ok: false, error: "未登录" };
  const name = (args?.name ?? "").trim();
  if (name.length < 1 || name.length > 30) return { ok: false, error: "门店名称需为 1~30 字" };
  const db = getPrisma();
  const token = issueToken();
  const storeId = await db.$transaction(async (tx) => {
    const store = await tx.store.create({ data: { name, phone: args.phone ?? null, status: "ACTIVE" } });
    // StoreSettings 受 RLS 保护：在新建门店的同一事务内绑定新租户上下文
    await withPgRlsContext(tx, store.id);
    await tx.storeMember.create({
      data: { storeId: store.id, userId: ctx.userId!, role: "OWNER", status: "ACTIVE", acceptedAt: new Date() },
    });
    await tx.storeSettings.create({ data: { storeId: store.id, storeName: name, updatedAt: new Date() } });
    await tx.session.create({
      data: { token, userId: ctx.userId!, storeId: store.id, mode: "CLOUD", expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
    });
    await audit(tx, store.id, ctx.userId!, "STORE_CREATE", store.id, { name });
    return store.id;
  });
  const user = await buildSessionUser(db, ctx.userId, storeId);
  if (!user) return { ok: false, error: "会话初始化失败" };
  return { ok: true, token, user };
}

/** 当前用户可进入的门店列表 */
export async function listStores(_args: unknown, ctx: Ctx): Promise<StoreSummary[]> {
  if (!ctx.userId) return [];
  return activeStores(getPrisma(), ctx.userId);
}

/** 切换门店：服务端重签绑定新 storeId 的会话并写审计（FR-05 / FR-06） */
export async function switchStore(
  args: SwitchStoreInput,
  ctx: Ctx
): Promise<{ ok: true; token: string; user: CloudSessionUser } | { ok: false; error: string }> {
  if (!ctx.userId || !ctx.token) return { ok: false, error: "未登录" };
  const db = getPrisma();
  const stores = await activeStores(db, ctx.userId);
  if (!stores.some((s) => s.id === args?.storeId)) return { ok: false, error: "无该门店权限" };
  const token = issueToken();
  await db.$transaction(async (tx) => {
    await tx.session.deleteMany({ where: { token: ctx.token } });
    await tx.session.create({
      data: { token, userId: ctx.userId!, storeId: args.storeId, mode: "CLOUD", expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
    });
    await audit(tx, args.storeId, ctx.userId!, "STORE_SWITCH", args.storeId);
  });
  const user = await buildSessionUser(db, ctx.userId, args.storeId);
  if (!user) return { ok: false, error: "会话初始化失败" };
  return { ok: true, token, user };
}

/** 发送邀请激活验证码（按 D-11 路由 100001 / 100004） */
export async function sendInvitationSmsCode(
  args: { inviteKey?: string; phone?: string },
  ctx?: { clientIp?: string }
) {
  const db = getPrisma();
  const inv = await db.storeInvitation.findUnique({ where: { inviteKey: args?.inviteKey ?? "" } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "邀请已失效，请联系门店老板重新邀请" };
  }
  const phone = normalizePhone(args.phone ?? "");
  if (phone !== inv.phone) return { ok: false, error: "请使用收到邀请的手机号完成验证" };
  const userExists = Boolean(await findUserByAccount(db, phone));
  return sendSmsCode(db, {
    phone,
    purpose: "INVITE_ACCEPT",
    invitationId: inv.id,
    userExists,
    ip: ctx?.clientIp,
  });
}
