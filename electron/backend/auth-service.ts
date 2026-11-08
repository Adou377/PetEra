// 认证服务：主进程直接调用 better-auth API（无 HTTP）。
// 会话载体从 cookie 换成「token 透传」：渲染进程发起 IPC 时携带 token。
// 登录复用 better-auth（signInUsername 在 DB 写入 session 记录）；会话校验改为直接查
// session 表（token 精确匹配 + 未过期 + 用户有效），绕开 HTTP cookie 签名层。
import { z } from "zod";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getAuth } from "./runtime";
import type { Ctx } from "../src/ipc";
import type {
  SessionUser,
  SignInResult,
  SessionResult,
  RegisterInput,
  RegisterResult,
  InitResult,
} from "@/lib/contract/auth";
import { isValidAccount, placeholderEmail } from "@/lib/account";

function normalizeUser(u: unknown): SessionUser | null {
  const raw = u as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return {
    id: String(raw.id),
    name: typeof raw.name === "string" && raw.name ? raw.name : (typeof raw.username === "string" ? raw.username : "员工"),
    username: typeof raw.username === "string" ? raw.username : "",
    role: raw.role === "BOSS" ? "BOSS" : "STAFF",
  };
}

/** 会话用户附带权限点：老板全量，店员查 UserPermission（查询失败按无权限处理） */
async function withPermissions(user: SessionUser): Promise<SessionUser> {
  if (user.role === "BOSS") return { ...user, permissions: ["*"] };
  try {
    const rows = await prisma.userPermission.findMany({
      where: { userId: user.id },
      select: { permissionKey: true },
    });
    return { ...user, permissions: rows.map((row) => row.permissionKey) };
  } catch {
    return { ...user, permissions: [] };
  }
}

export async function signIn(args: { username?: string; password?: string }): Promise<SignInResult> {
  const username = args?.username?.trim() ?? "";
  const password = args?.password ?? "";
  if (!username || !password) return { ok: false, error: "请输入账号和密码" };
  if (!isValidAccount(username)) return { ok: false, error: "账号需为手机号（11 位）或邮箱" };
  try {
    const data = await getAuth().api.signInUsername({
      body: { username, password },
    });
    const token = (data as { token?: string })?.token;
    const baseUser = normalizeUser((data as { user?: unknown })?.user);
    if (!token || !baseUser) return { ok: false, error: "登录失败" };
    // better-auth 登录不校验 User.active，需在此拦截停用账号，并撤销刚签发的会话
    const dbUser = await prisma.user
      .findUnique({ where: { id: baseUser.id }, select: { active: true } })
      .catch(() => null);
    if (dbUser && dbUser.active === false) {
      await prisma.session.deleteMany({ where: { token } }).catch(() => {});
      return { ok: false, error: "账号已停用，请联系老板启用" };
    }
    return { ok: true, token, user: await withPermissions(baseUser) };
  } catch {
    // 区分"未注册"与"密码错误"，提示更明确
    const existing = await prisma.user
      .findUnique({ where: { username }, select: { id: true } })
      .catch(() => null);
    if (!existing) return { ok: false, error: "该账号未注册，请先注册" };
    return { ok: false, error: "密码不正确或账号已停用" };
  }
}

// 机器是否已初始化（是否存在任意本地账号）：决定登录页默认 Tab / 是否开放注册
export async function checkInitialized(_args: unknown): Promise<InitResult> {
  try {
    const count = await prisma.user.count();
    return { ok: true, hasAccounts: count > 0 };
  } catch {
    return { ok: false, error: "初始化状态查询失败" };
  }
}

const registerSchema = z.object({
  account: z.string().min(3).max(64),
  password: z.string().min(6, "密码至少 6 位").max(100),
  name: z.string().min(1, "请输入昵称或姓名").max(30),
});

/**
 * 注册（注册制，纯本地）：
 * - 仅用于首次安装创建老板(BOSS)账号；门店已初始化后注册通道关闭
 * - 店员(STAFF)账号统一由老板在「设置 → 员工账号」中创建
 * - 账号仅写入本地 SQLite（手机号/邮箱本机唯一），注册成功直接签发会话返回 token
 */
export async function register(args: RegisterInput): Promise<RegisterResult> {
  const parsed = registerSchema.safeParse(args ?? {});
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "参数错误" };
  if (!isValidAccount(parsed.data.account)) {
    return { ok: false, error: "账号需为手机号（11 位）或邮箱" };
  }

  const { account, password, name } = parsed.data;
  const email = placeholderEmail(account);

  // 注册通道只用于创建老板账号：门店已初始化则不再开放（店员由老板在设置内创建）
  const hasAccounts = await prisma.user.count().catch(() => 0);
  if (hasAccounts > 0) {
    return { ok: false, error: "本店已初始化，请由老板在「设置 → 员工账号」中创建账号" };
  }

  try {
    const user = await prisma.user.create({
      data: {
        name,
        email,
        emailVerified: true,
        username: account,
        role: "BOSS",
        active: true,
      },
    });
    await prisma.account.create({
      data: {
        userId: user.id,
        providerId: "credential",
        accountId: user.id,
        password: await bcrypt.hash(password, 10),
      },
    });
    const token = await issueSession(account, password);
    const u = normalizeUser(user);
    if (!u) throw new Error("注册用户构造失败");
    return { ok: true, token, user: await withPermissions(u) };
  } catch (e) {
    // 本地写入失败（多为账号重复）
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "该账号已被注册" };
    }
    return { ok: false, error: "注册失败，请重试" };
  }
}

/** 注册后直接签发会话（等价 signInUsername 的 token 签发） */
async function issueSession(username: string, password: string): Promise<string> {
  const data = await getAuth().api.signInUsername({ body: { username, password } });
  const token = (data as { token?: string })?.token;
  if (!token) throw new Error("会话签发失败");
  return token;
}

/** 校验会话 token：查 session 表（token 匹配 + 未过期）+ 用户有效性，返回聚合用户（无则 null） */
export async function verifyToken(token: string): Promise<SessionUser | null> {
  if (!token) return null;
  try {
    const session = await prisma.session.findUnique({ where: { token } });
    if (!session) return null;
    if (session.expiresAt.getTime() < Date.now()) return null;
    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) return null;
    if ("active" in user && (user as { active?: boolean }).active === false) return null;
    const normalized = normalizeUser(user);
    if (!normalized) return null;
    return withPermissions(normalized);
  } catch {
    return null;
  }
}

export async function getSession(_args: unknown, ctx: Ctx): Promise<SessionResult> {
  const user = await verifyToken(ctx.token);
  if (!user) return { ok: false, error: "未登录或会话已过期" };
  return { ok: true, user };
}

export async function signOut(_args: unknown, ctx: Ctx): Promise<{ ok: true }> {
  const token = ctx.token;
  if (token) {
    try {
      await prisma.session.deleteMany({ where: { token } });
    } catch {
      // 忽略：目标记录可能已不存在
    }
  }
  return { ok: true };
}