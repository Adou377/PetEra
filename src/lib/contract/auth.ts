// 认证契约：渲染进程客户端与 Electron 主进程共享的纯类型（编译期擦除，不会进入前端 bundle）
// 单店单老板形态：登录账号只有老板，不再携带角色与权限点。
export type SessionUser = {
  id: string;
  name: string;
  username: string;
  /** 头像引用：压缩后的 data URL；null 表示默认头像（未来可扩展为云端 URL） */
  image: string | null;
};

export type SignInResult =
  | { ok: true; token: string; user: SessionUser }
  | { ok: false; error: string };

export type SessionResult =
  | { ok: true; user: SessionUser }
  | { ok: false; error: string };

// 注册制：注册入参（账号=手机号或邮箱，仅格式校验；不发验证码）
export type RegisterInput = {
  account: string;
  password: string;
  name: string;
};

// 注册成功直接返回 token+user（与登录同构，注册后自动进入应用）
export type RegisterResult = SignInResult;

// 机器是否已初始化（决定登录页默认 Tab / 是否开放注册：仅未初始化时注册老板账号）
export type InitResult = { ok: true; hasAccounts: boolean } | { ok: false; error: string };

// 忘记密码：单机离线场景无法发短信/邮件，改为在本地数据目录生成一次性重置码，
// 能读取该文件即视为拥有本机数据目录的访问权限（与数据库同级的信任边界）。
export type PasswordResetRequestInput = {
  account: string;
};

export type PasswordResetChallengeResult =
  | { ok: true; filePath: string; expiresAt: string }
  | { ok: false; error: string };

export type PasswordResetInput = {
  account: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
};

export type PasswordResetResult = { ok: true } | { ok: false; error: string };

export type OpenResetFolderResult = { ok: true } | { ok: false; error: string };
