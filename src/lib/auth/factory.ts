// better-auth 实例工厂：Electron 主进程经 runtime 调用 createAuth 构造本地认证实例（无 HTTP 服务端入口）。
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { username } from "better-auth/plugins/username";
import bcrypt from "bcryptjs";
import type { PrismaClient } from "@/generated/prisma/client";
import { isValidAccount } from "@/lib/account";

export function createAuth(
  prisma: PrismaClient,
  opts: { secret?: string; baseURL?: string } = {}
) {
  return betterAuth({
    // 离线软件：显式关闭 better-auth 遥测，避免任何外发请求
    telemetry: { enabled: false },
    // 显式优先，缺省回退环境变量（与原服务端流程一致）
    secret: opts.secret ?? process.env.BETTER_AUTH_SECRET,
    baseURL: opts.baseURL ?? process.env.BETTER_AUTH_URL ?? "http://localhost",
    database: prismaAdapter(prisma, {
      provider: "sqlite",
    }),
    emailAndPassword: {
      enabled: true,
      // 统一用 bcrypt 哈希（与 seed 一致），覆盖默认 scrypt
      password: {
        hash: async (password) => bcrypt.hash(password, 10),
        verify: async ({ hash, password }) => bcrypt.compare(password, hash),
      },
    },
    // 启用 username 插件：账号改用"手机号或邮箱"登录，绕开 better-auth 对 email 字段的邮箱格式校验。
    // 覆盖默认正则放行手机号/邮箱（默认 ^[a-zA-Z0-9_.]+$ 不含 @）；登录路径同样执行该校验，必须同步放开。
    plugins: [
      username({
        minUsernameLength: 3,
        maxUsernameLength: 64,
        usernameValidator: (u) => isValidAccount(u),
      }),
    ],
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: true,
          defaultValue: "STAFF",
          input: false,
        },
        phone: {
          type: "string",
          required: false,
          input: true,
        },
        active: {
          type: "boolean",
          required: false,
          defaultValue: true,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
    },
  });
}