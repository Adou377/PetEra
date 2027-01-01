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
import { revalidateLocalBindingCached } from "./binding-verify";

function normalizeUser(u: unknown): SessionUser | null {
  const raw = u as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return {
    id: String(raw.id),
    name: typeof raw.name === "string" && raw.name ? raw.name : (typeof raw.username === "string" ? raw.username : "老板"),
    username: typeof raw.username === "string" ? raw.username : "",
    image: typeof raw.image === "string" && raw.image ? raw.image : null,
  };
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
      return { ok: false, error: "账号已停用" };
    }
    return { ok: true, token, user: baseUser };
  } catch {
    // 区分「未注册」/「账号已停用」/「密码不正确」，提示更明确
    //
    // P2-13：原提示写「密码不正确或账号已停用」是**误导** ——
    //   停用账号能通过 better-auth 的密码校验，走到上面第 56 行就被拦下并返回
    //   「账号已停用」，**根本到不了这个 catch 分支**。
    //   所以能落到这里的只有「密码错误」。这里仍查一次 active 做兜底
    //   （万一 better-auth 行为变化导致停用账号抛错），但两者分开提示。
    const existing = await prisma.user
      .findUnique({ where: { username }, select: { id: true, active: true } })
      .catch(() => null);
    if (!existing) return { ok: false, error: "该账号未注册，请先注册" };
    if (existing.active === false) {
      // 兜底：better-auth 可能已为该账号签发会话，登出账号不该留有效会话
      await prisma.session.deleteMany({ where: { userId: existing.id } }).catch(() => {});
      return { ok: false, error: "账号已停用" };
    }
    return { ok: false, error: "密码不正确" };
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
 * - 仅用于首次安装创建老板账号；门店已初始化后注册通道关闭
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

  // 注册通道只用于创建老板账号：门店已初始化则不再开放
  const hasAccounts = await prisma.user.count().catch(() => 0);
  if (hasAccounts > 0) {
    return { ok: false, error: "本店已初始化，请使用老板账号登录" };
  }

  try {
    // 用户与凭据必须同事务写入。历史上 account.create 失败会留下孤儿 User，
    // 而「本店是否已初始化」只看 User 数量 —— 孤儿用户会让注册通道永久关闭，
    // 且该账号没有密码记录、根本登录不了，等于机器锁死。
    const hashed = await bcrypt.hash(password, 10);
    const user = await prisma.$transaction(async (tx) => {
      // 事务内再查一次：并发双注册时，不能两个都通过外层的 hasAccounts 检查
      const count = await tx.user.count();
      if (count > 0) throw new Error("ALREADY_INITIALIZED");
      const u = await tx.user.create({
        data: {
          name,
          email,
          emailVerified: true,
          username: account,
          active: true,
        },
      });
      await tx.account.create({
        data: {
          userId: u.id,
          providerId: "credential",
          accountId: u.id,
          password: hashed,
        },
      });
      return u;
    });
    const token = await issueSession(account, password);
    const u = normalizeUser(user);
    if (!u) throw new Error("注册用户构造失败");
    return { ok: true, token, user: u };
  } catch (e) {
    // 本地写入失败（多为账号重复）
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "该账号已被注册" };
    }
    if ((e as Error).message === "ALREADY_INITIALIZED") {
      return { ok: false, error: "本店已初始化，请使用老板账号登录" };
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
    // 多店选店前的临时令牌禁止访问任何业务数据（FR-02）
    if (session.mode === "CLOUD" && !session.storeId) return null;
    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) return null;
    if ("active" in user && (user as { active?: boolean }).active === false) return null;
    // P2-7：本机绑定会话在线时联网复核（成员被移除 / 账号停用立即失效；离线按本地会话规则）
    if (session.mode !== "CLOUD" && session.storeId) {
      const remote = await revalidateLocalBindingCached();
      if (remote.reachable && !remote.ok) {
        await prisma.session
          .deleteMany({ where: { storeId: session.storeId, mode: "LOCAL" } })
          .catch(() => {});
        return null;
      }
    }
    const normalized = normalizeUser(user);
    if (!normalized) return null;
    return {
      ...normalized,
      storeId: session.storeId ?? undefined,
      mode: session.mode === "CLOUD" ? "CLOUD" : "LOCAL",
    };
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
