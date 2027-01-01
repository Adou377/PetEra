"use client";

// 云端身份校验表单（登录 / 注册并开店）：云端模式入口与桌面本机入口「首次启用」共用。
// 认证成功后的去向由调用方 onAuthenticated 决定（直入云端 / 签发离线凭据并绑定本机）。
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { toast } from "sonner";
import { useAuth } from "@/providers/auth-provider";
import { ForgotPasswordDialog } from "@/components/auth/forgot-password-dialog";
import { LegalDialog } from "@/components/legal/legal-dialog";
import type { LegalDocKey } from "@/components/legal/legal-document";

export type CloudIdentityFormProps = {
  /** cloud：云端模式入口默认文案；local：本机模式入口首次启用文案；upgrade：本机模式内迁移到云端模式文案 */
  variant?: "cloud" | "local" | "upgrade";
  initialTab?: "login" | "register";
  /** 是否显示「注册并开店」页签（本机已绑定云端门店时只允许登录原账号） */
  registerEnabled?: boolean;
  /** 认证成功（云端会话已签发）后执行；返回 Promise 时按钮保持 loading 直到完成 */
  onAuthenticated: () => void | Promise<void>;
  /** 切换登录/注册页签时回调（供入口页同步地址栏，返回时恢复原页签） */
  onTabChange?: (tab: "login" | "register") => void;
  /** 表单上方说明区（如本机首次启用说明） */
  intro?: React.ReactNode;
};

export function CloudIdentityForm({
  variant = "cloud",
  initialTab,
  registerEnabled = true,
  onAuthenticated,
  onTabChange,
  intro,
}: CloudIdentityFormProps) {
  const { cloudSignIn, cloudRegister, sendCloudSmsCode } = useAuth();

  const defaultTab = (registerEnabled ? initialTab : undefined) ?? "login";
  const [tab, setTab] = useState<"login" | "register">(defaultTab);
  const [pending, setPending] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocKey | null>(null);

  // 登录
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  // 注册
  const [regPhone, setRegPhone] = useState("");
  const [regCode, setRegCode] = useState("");
  const [regName, setRegName] = useState("");
  const [regStoreName, setRegStoreName] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [agreement, setAgreement] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);

  const labels =
    variant === "local"
      ? {
          loginTab: "登录云端账号",
          registerTab: "注册云端账号",
          loginSubmit: "登录并开启本机模式",
          registerSubmit: "注册并开启本机模式",
          loginPending: "校验中…",
          registerPending: "注册中…",
        }
      : variant === "upgrade"
        ? {
            loginTab: "登录云端账号",
            registerTab: "注册并开店",
            loginSubmit: "登录并开始迁移",
            registerSubmit: "注册并开始迁移",
            loginPending: "登录中…",
            registerPending: "注册中…",
          }
        : {
            loginTab: "云端登录",
            registerTab: "注册并开店",
            loginSubmit: "登录云端模式",
            registerSubmit: "注册并创建门店",
            loginPending: "登录中…",
            registerPending: "注册中…",
          };

  const requestCode = async (phone: string) => {
    setPending(true);
    try {
      const res = await sendCloudSmsCode({ phone, purpose: "REGISTER" });
      if (!res.ok) {
        toast.error(res.error ?? "验证码发送失败");
        return;
      }
      // 生产构建中 process.env.NODE_ENV 折叠为 "production"，devCode 分支被剔除
      if (process.env.NODE_ENV !== "production" && res.devCode) {
        setDevCode(res.devCode);
      } else {
        setDevCode(null);
      }
      toast.success("验证码已发送");
    } finally {
      setPending(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      const res = await cloudSignIn({ account, password });
      if (res.ok) {
        await onAuthenticated();
      } else if (!res.needStoreSelect) {
        toast.error(res.error ?? "登录失败");
      }
      // needStoreSelect：调用方（入口面板）会渲染门店选择，不提示错误
    } finally {
      setPending(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      const res = await cloudRegister({
        phone: regPhone,
        code: regCode,
        password: regPassword,
        name: regName,
        storeName: regStoreName,
        agreement,
      });
      if (res.ok) {
        await onAuthenticated();
      } else if (!res.needStoreSelect) {
        toast.error(res.error ?? "注册失败");
      }
    } finally {
      setPending(false);
    }
  };

  const inlineLinkClass =
    "mx-1 inline cursor-pointer align-baseline text-caption text-primary-ink underline underline-offset-2 hover:no-underline";

  return (
    <div className="space-y-4">
      {intro}
      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = v as "login" | "register";
          setTab(next);
          onTabChange?.(next);
        }}
      >
        {registerEnabled ? (
          <TabsList className="self-center">
            <TabsTrigger value="login">{labels.loginTab}</TabsTrigger>
            <TabsTrigger value="register">{labels.registerTab}</TabsTrigger>
          </TabsList>
        ) : null}
        <TabsContent value="login">
          <form onSubmit={handleLogin} className="space-y-3 pt-4">
            <Input placeholder="手机号" value={account} onChange={(e) => setAccount(e.target.value)} />
            <Input type="password" placeholder="密码" value={password} onChange={(e) => setPassword(e.target.value)} />
            <div className="-mt-1 flex justify-end">
              <Button
                variant="link"
                size="sm"
                type="button"
                onClick={() => setForgotOpen(true)}
                className="h-auto text-xs text-primary-ink transition-colors hover:underline"
              >
                忘记密码？
              </Button>
            </div>
            <Button type="submit" size="lg" fullWidth loading={pending} loadingLabel={labels.loginPending}>
              {labels.loginSubmit}
            </Button>
          </form>
        </TabsContent>
        <TabsContent value="register">
          <form onSubmit={handleRegister} className="space-y-3 pt-4">
            <Input placeholder="手机号" value={regPhone} onChange={(e) => setRegPhone(e.target.value)} />
            <div className="flex gap-2">
              <Input placeholder="短信验证码" value={regCode} onChange={(e) => setRegCode(e.target.value)} />
              <Button type="button" variant="outline" disabled={pending} onClick={() => requestCode(regPhone)}>
                获取验证码
              </Button>
            </div>
            {process.env.NODE_ENV !== "production" && devCode && (
              <div className="rounded-md bg-secondary px-3 py-2 text-caption" data-testid="dev-code-hint">
                测试环境验证码：{devCode}
              </div>
            )}
            <Input placeholder="姓名（1~30 字）" value={regName} onChange={(e) => setRegName(e.target.value)} />
            <Input placeholder="门店名称（1~30 字）" value={regStoreName} onChange={(e) => setRegStoreName(e.target.value)} />
            <Input
              type="password"
              placeholder="密码（≥8 位，含字母与数字）"
              value={regPassword}
              onChange={(e) => setRegPassword(e.target.value)}
            />
            <label className="flex items-start gap-2 text-caption text-muted-foreground">
              <input
                type="checkbox"
                checked={agreement}
                onChange={(e) => setAgreement(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
              />
              <span>
                我已阅读并同意
                <Button
                  type="button"
                  variant="link"
                  bareContent
                  className={inlineLinkClass}
                  onClick={() => setLegalDoc("terms")}
                >
                  服务协议
                </Button>
                与
                <Button
                  type="button"
                  variant="link"
                  bareContent
                  className={inlineLinkClass}
                  onClick={() => setLegalDoc("privacy")}
                >
                  个人信息处理告知
                </Button>
                。
              </span>
            </label>
            <Button type="submit" size="lg" fullWidth loading={pending} loadingLabel={labels.registerPending}>
              {labels.registerSubmit}
            </Button>
          </form>
        </TabsContent>
      </Tabs>
      <ForgotPasswordDialog
        open={forgotOpen}
        onOpenChange={setForgotOpen}
        defaultAccount={account}
      />
      <LegalDialog
        doc={legalDoc}
        open={legalDoc !== null}
        onOpenChange={(open) => {
          if (!open) setLegalDoc(null);
        }}
      />
    </div>
  );
}
