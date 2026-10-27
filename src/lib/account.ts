// 账号校验共享工具：认证（注册/登录）与员工创建共用，保证规则一致。
// 账号 = 手机号（中国大陆 11 位）或邮箱；仅格式校验，不发送验证码。

/** 邮箱占位域名（本地库 User.email unique 不撞；better-auth 需要 email 字段） */
export const ACCOUNT_EMAIL_DOMAIN = "petera.local";

/** 手机号：1 开头 11 位数字 */
const PHONE_RE = /^1\d{10}$/;
/** 邮箱：常规格式宽松校验 */
const EMAIL_RE = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/;

/** 是否为合法账号（手机号或邮箱） */
export function isValidAccount(account: string): boolean {
  const a = account?.trim() ?? "";
  return PHONE_RE.test(a) || EMAIL_RE.test(a);
}

export function isPhone(account: string): boolean {
  return PHONE_RE.test(account?.trim() ?? "");
}

/** 由账号推导本地 User.email 唯一占位：邮箱账号直接用；手机号用 ${账号}@petera.local */
export function placeholderEmail(account: string): string {
  const a = account.trim();
  return isPhone(a) ? `${a}@${ACCOUNT_EMAIL_DOMAIN}` : a;
}