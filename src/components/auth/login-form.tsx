"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { User, Lock, LogIn, UserPlus } from "lucide-react";
import { useAuth } from "@/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { toast } from "sonner";
import { isValidAccount } from "@/lib/account";
import { ForgotPasswordDialog } from "@/components/auth/forgot-password-dialog";

// 两个面板同格叠放，隐藏面板由 globals.css 中的 [data-login-panels] 规则保持参与布局
const panelClassName =
  "col-start-1 row-start-1 transition-opacity duration-200 ease-out data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-100 [&[hidden]]:pointer-events-none [&[hidden]]:opacity-0";

// 服务端与首次客户端渲染为 false，水合后为 true：用于避免首屏按最高面板撑开再回缩
const subscribeNoop = () => () => {};

// 字段级校验错误就近内联显示；提交/服务端错误用 Toast，避免常驻占位
type FieldError = { field: "account" | "name" | "password"; message: string };

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { signIn, register, hasAccounts } = useAuth();
  const [tab, setTab] = useState<"login" | "register">("login");
  const [touched, setTouched] = useState(false);
  // 注册通道仅用于首次安装创建老板账号；门店已初始化后后端会拒绝注册。
  // 两个 Tab 始终渲染，避免只留登录时 TabsList 被拉宽；未初始化默认落注册 Tab，已初始化默认落登录 Tab。
  const canRegister = hasAccounts === false;
  const activeTab = touched ? tab : canRegister ? "register" : "login";

  // 登录表单
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // 注册表单
  const [account, setAccount] = useState("");
  const [name, setName] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [forgotOpen, setForgotOpen] = useState(false);

  // 面板自然高度：容器高度跟随当前 Tab，切换时用 CSS 过渡平滑变化，不预留空白
  const hydrated = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const loginFormRef = useRef<HTMLFormElement>(null);
  const registerFormRef = useRef<HTMLFormElement>(null);
  const [heights, setHeights] = useState({ login: 0, register: 0 });

  useLayoutEffect(() => {
    if (!hydrated) return;
    const measure = () => {
      const login = loginFormRef.current?.offsetHeight ?? 0;
      const register = registerFormRef.current?.offsetHeight ?? 0;
      setHeights((prev) =>
        prev.login === login && prev.register === register
          ? prev
          : { login, register }
      );
    };
    // 首帧前同步测量，避免隐藏面板参与布局后卡片先撑高再回缩
    measure();
    const observer = new ResizeObserver(measure);
    if (loginFormRef.current) observer.observe(loginFormRef.current);
    if (registerFormRef.current) observer.observe(registerFormRef.current);
    return () => observer.disconnect();
  }, [hydrated]);

  const goNext = () => {
    const next = searchParams.get("next");
    router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setFieldError(null);
    try {
      if (!isValidAccount(username)) {
        setFieldError({
          field: "account",
          message: "账号需为手机号（11 位）或邮箱",
        });
        return;
      }
      const result = await signIn(username, password);
      if (!result.ok) {
        toast.error(result.error ?? "账号或密码错误", { id: "auth-error" });
      } else {
        toast.success("登录成功");
        goNext();
      }
    } catch {
      toast.error("登录时发生错误，请重试", { id: "auth-error" });
    } finally {
      setPending(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    setFieldError(null);
    try {
      const a = account.trim();
      if (!isValidAccount(a)) {
        setFieldError({
          field: "account",
          message: "账号需为手机号（11 位）或邮箱",
        });
        return;
      }
      if (!name.trim()) {
        setFieldError({ field: "name", message: "请输入昵称或姓名" });
        return;
      }
      if (regPassword.length < 6) {
        setFieldError({ field: "password", message: "密码至少 6 位" });
        return;
      }
      const result = await register(a, regPassword, name.trim());
      if (!result.ok) {
        toast.error(result.error ?? "注册失败", { id: "auth-error" });
      } else {
        toast.success("注册成功，门店初始化完成");
        goNext();
      }
    } catch {
      toast.error("注册时发生错误，请重试", { id: "auth-error" });
    } finally {
      setPending(false);
    }
  };

  return (
    <Tabs value={activeTab} onValueChange={(v) => {
      setTouched(true);
      setTab(v as "login" | "register");
      setFieldError(null);
    }}>
      <TabsList stretch="full" className="mb-5">
        <TabsTrigger value="login">登录</TabsTrigger>
        <TabsTrigger value="register">注册</TabsTrigger>
      </TabsList>

      {/* 面板自然高度叠放，外层高度跟随当前 Tab 平滑过渡，避免整卡片瞬跳 */}
      <div
        className="grid overflow-clip transition-[height] duration-300 ease-out [overflow-clip-margin:4px]"
        style={{ height: hydrated && heights[activeTab] > 0 ? heights[activeTab] : undefined }}
        data-login-panels
        data-panels-ready={hydrated ? "" : undefined}
      >
        <TabsContent
          value="login"
          keepMounted
          aria-hidden={activeTab !== "login"}
          className={panelClassName}
        >
          <form ref={loginFormRef} onSubmit={handleLogin} className="space-y-4">
            <div>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="text"
                  aria-label="手机号或邮箱"
                  placeholder="手机号或邮箱"
                  className="pl-9"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  aria-invalid={fieldError?.field === "account"}
                  required
                  autoComplete="username"
                />
              </div>
              {fieldError?.field === "account" && (
                <p className="mt-1 text-xs text-destructive" role="alert">
                  {fieldError.message}
                </p>
              )}
            </div>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="password"
                aria-label="密码"
                placeholder="密码"
                className="pl-9"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>
            {hasAccounts === true && (
              <div className="-mt-2 flex justify-end">
                <Button variant="link" size="sm"
                  type="button"
                  onClick={() => setForgotOpen(true)}
                  className="text-xs text-primary-ink transition-colors hover:underline h-auto"
                >
                  忘记密码？
                </Button>
              </div>
            )}
            <Button type="submit" className="w-full" disabled={pending}>
              <LogIn className="h-4 w-4" />
              {pending ? "登录中…" : "登录"}
            </Button>
          </form>
        </TabsContent>

        <TabsContent
          value="register"
          keepMounted
          aria-hidden={activeTab !== "register"}
          className={panelClassName}
        >
          <form ref={registerFormRef} onSubmit={handleRegister} className="space-y-4">
            {canRegister ? (
              <p className="text-xs text-muted-foreground">
                首次注册将创建老板账号，并完成门店初始化
                <br />
                系统只有老板一个登录账号，员工请在“设置 → 员工名册”中维护
              </p>
            ) : hasAccounts === true ? (
              <p className="text-xs text-muted-foreground">
                门店已初始化，注册通道已关闭。
                <br />
                忘记密码可在登录页点击「忘记密码」重置。
              </p>
            ) : null}
            <div>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="text"
                  aria-label="手机号或邮箱"
                  placeholder="手机号或邮箱（登录账号）"
                  className="pl-9"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  aria-invalid={fieldError?.field === "account"}
                  required
                  autoComplete="username"
                />
              </div>
              {fieldError?.field === "account" && (
                <p className="mt-1 text-xs text-destructive" role="alert">
                  {fieldError.message}
                </p>
              )}
            </div>
            <div>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="text"
                  aria-label="昵称或姓名"
                  placeholder="昵称或姓名"
                  className="pl-9"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={fieldError?.field === "name"}
                  required
                  autoComplete="name"
                />
              </div>
              {fieldError?.field === "name" && (
                <p className="mt-1 text-xs text-destructive" role="alert">
                  {fieldError.message}
                </p>
              )}
            </div>
            <div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="password"
                  aria-label="设置密码"
                  placeholder="设置密码（至少 6 位）"
                  className="pl-9"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  aria-invalid={fieldError?.field === "password"}
                  required
                  autoComplete="new-password"
                />
              </div>
              {fieldError?.field === "password" && (
                <p className="mt-1 text-xs text-destructive" role="alert">
                  {fieldError.message}
                </p>
              )}
            </div>
            <Button type="submit" className="w-full" disabled={pending}>
              <UserPlus className="h-4 w-4" />
              {pending ? "注册中…" : "注册并登录"}
            </Button>
          </form>
        </TabsContent>
      </div>

      <ForgotPasswordDialog
        open={forgotOpen}
        onOpenChange={setForgotOpen}
        defaultAccount={username}
      />
    </Tabs>
  );
}