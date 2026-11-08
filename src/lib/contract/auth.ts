// 认证契约：渲染进程客户端与 Electron 主进程共享的纯类型（编译期擦除，不会进入前端 bundle）
export type SessionUser = {
  id: string;
  name: string;
  username: string;
  role: "BOSS" | "STAFF";
  /** 权限点清单；老板为 ["*"]，店员为实际勾选项（用于侧栏入口与页面兜底） */
  permissions?: string[];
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