"use client";

// 忘记密码（D-09）：单机模式断网不允许找回密码，必须联网后走云端短信验证码重置；
// 本地重置码文件流程已下线。重置成功后吊销该用户全部会话。
import { useEffect, useState } from "react";
import { Check, KeyRound, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";

type ResetRequestResult = { ok: boolean; devCode?: string; error?: string };
type ResetResult = { ok: boolean; error?: string };

export function ForgotPasswordDialog({
  open,
  onOpenChange,
  defaultAccount = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultAccount?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form">
        {/* 关闭即卸载，重新打开时清空输入与验证码状态 */}
        {open && (
          <ForgotPasswordForm defaultAccount={defaultAccount} onClose={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ForgotPasswordForm({
  defaultAccount,
  onClose,
}: {
  defaultAccount: string;
  onClose: () => void;
}) {
  const [account, setAccount] = useState(defaultAccount);
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = () => setOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const requestCode = async () => {
    if (offline) {
      setError("重置密码需联网，请连接网络后重试");
      return;
    }
    const value = account.trim();
    if (!/^1\d{10}$/.test(value.replace(/[\s-]/g, ""))) {
      setError("请输入正确的 11 位手机号");
      return;
    }
    setPending(true);
    setError(null);
    try {
      // P2-9：走专用找回密码通道（后端校验账号已注册且未停用后才发码），
      // 不能直接调用通用 cloud:sendSmsCode 绕过账号状态校验。
      const res = await invoke<ResetRequestResult>(Channel.cloudRequestPasswordReset, {
        account: value,
      });
      if (!res.ok) {
        setError(res.error ?? "验证码发送失败");
        return;
      }
      setSent(true);
      // 生产构建中 devCode 分支被编译期移除
      if (process.env.NODE_ENV !== "production" && res.devCode) setDevCode(res.devCode);
      else setDevCode(null);
      toast.success("验证码已发送，10 分钟内有效");
    } catch {
      setError("重置密码需联网，请连接网络后重试");
    } finally {
      setPending(false);
    }
  };

  const submitReset = async () => {
    if (offline) {
      setError("重置密码需联网，请连接网络后重试");
      return;
    }
    if (!/^\d{6}$/.test(code.trim())) {
      setError("请输入 6 位数字验证码");
      return;
    }
    if (newPassword.length < 8 || !/[a-zA-Z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError("新密码至少 8 位且需包含字母与数字");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await invoke<ResetResult>(Channel.cloudResetPassword, {
        account: account.trim(),
        code: code.trim(),
        newPassword,
        confirmPassword,
      });
      if (!result.ok) {
        setError(result.error ?? "重置失败，请重试");
        return;
      }
      toast.success("密码已重置，请使用新密码登录");
      onClose();
    } catch {
      setError("重置密码需联网，请连接网络后重试");
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle hint="重置密码需联网，验证码将通过短信发送">忘记密码</DialogTitle>
      </DialogHeader>

      <div className="space-y-4">
        <div>
          <Label htmlFor="forgot-account">手机号</Label>
          <div className="flex gap-2">
            <Input
              id="forgot-account"
              value={account}
              onChange={(event) => {
                setAccount(event.target.value);
                setError(null);
              }}
              placeholder="接收邀请或注册时的手机号"
              autoComplete="username"
            />
            <Button
              type="button"
              variant="outline"
              onClick={requestCode}
              disabled={pending || offline || !account.trim()}
              title={offline ? "联网后可用" : undefined}
            >
              {sent ? <RefreshCw className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
              {sent ? "重新发送" : "获取验证码"}
            </Button>
          </div>
        </div>

        {sent && (
          <>
            <div>
              <Label htmlFor="forgot-code">短信验证码</Label>
              <Input
                id="forgot-code"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, ""));
                  setError(null);
                }}
                placeholder="6 位数字验证码"
                className="tabular"
              />
            </div>
            {process.env.NODE_ENV !== "production" && devCode && (
              <div className="rounded-md bg-secondary px-3 py-2 text-caption" data-testid="dev-code-hint">
                测试环境验证码：{devCode}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="forgot-new">新密码</Label>
                <Input
                  id="forgot-new"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setError(null);
                  }}
                  placeholder="≥8 位，含字母与数字"
                />
              </div>
              <div>
                <Label htmlFor="forgot-confirm">确认新密码</Label>
                <Input
                  id="forgot-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setError(null);
                  }}
                  placeholder="再次输入新密码"
                />
              </div>
            </div>
          </>
        )}

        {offline && (
          <p role="alert" className="text-caption text-warning">
            重置密码需联网，请连接网络后重试
          </p>
        )}
        {error ? (
          <p role="alert" className="text-caption text-destructive" aria-live="polite">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button
            onClick={submitReset}
            disabled={
              pending ||
              offline ||
              !sent ||
              code.length !== 6 ||
              newPassword.length < 8 ||
              newPassword !== confirmPassword
            }
            title={offline ? "联网后可用" : undefined}
          >
            <Check className="h-4 w-4" />
            {pending ? "重置中…" : "重置密码"}
          </Button>
        </div>
      </div>
    </>
  );
}
