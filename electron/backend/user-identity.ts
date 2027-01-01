// 云端账号身份解析：历史单机版账号只有 username（手机号）与占位邮箱，phone 列为空。
// 登录/注册/找回密码/邀请必须统一按「phone → username → 占位邮箱」解析同一身份，
// 否则会出现「登录说未注册、注册说已注册」的分裂状态。
import type { PrismaClient } from "@/generated/prisma/client";
import { placeholderEmail } from "@/lib/account";
import { normalizePhone } from "@/lib/sms-code";

export type AccountUser = {
  id: string;
  phone: string | null;
  username: string;
  active: boolean;
};

type UserReader = Pick<PrismaClient, "user">;

/** 按账号定位用户：点击手机号账号时兼容 phone 为空的历史行 */
export async function findUserByAccount(
  db: UserReader,
  rawAccount: string
): Promise<AccountUser | null> {
  const account = (rawAccount ?? "").trim();
  if (!account) return null;
  const phone = normalizePhone(account);
  const keys: Array<{ phone: string } | { username: string } | { email: string }> = [];
  if (phone) {
    // 顺序固定：手机号主键优先，其次历史 username，最后占位邮箱
    keys.push({ phone }, { username: phone }, { email: placeholderEmail(phone) });
    if (account !== phone) keys.push({ username: account });
  } else {
    keys.push({ username: account }, { email: placeholderEmail(account) });
  }
  for (const where of keys) {
    const user = await db.user.findUnique({
      where,
      select: { id: true, phone: true, username: true, active: true },
    });
    if (user) return user;
  }
  return null;
}

/** 历史行补写 phone：仅在 phone 为空时写入，唯一键冲突等失败不影响主流程 */
export async function backfillUserPhone(
  db: UserReader,
  user: Pick<AccountUser, "id" | "phone">,
  phone: string
): Promise<void> {
  if (!phone || user.phone) return;
  try {
    await db.user.update({ where: { id: user.id }, data: { phone } });
    user.phone = phone;
  } catch {
    // 数据迁移负责兜底；此处失败只影响后续短信类功能，不影响本次会话
  }
}
