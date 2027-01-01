// 认证契约：渲染进程客户端与 Electron 主进程共享的纯类型（编译期擦除，不会进入前端 bundle）
// 单店单老板形态：登录账号只有老板，不再携带角色与权限点。
export type SessionMode = "LOCAL" | "CLOUD";

export type SessionUser = {
  id: string;
  name: string;
  username: string;
  /** 头像引用：压缩后的 data URL；null 表示默认头像（未来可扩展为云端 URL） */
  image: string | null;
  /** 服务端会话绑定的租户 ID（P1 起强制注入，禁止前端指定） */
  storeId?: string;
  /** 运行模式：LOCAL=桌面单机本地库，CLOUD=云端 HTTP */
  mode?: SessionMode;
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

// 忘记密码：D-09 单机模式断网不允许找回密码，必须联网后走云端短信验证码重置
// （cloud:requestPasswordReset / cloud:resetPassword），本地重置码文件流程已下线。
