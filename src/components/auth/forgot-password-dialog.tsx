"use client";

// 忘记密码：单机离线软件没有短信 / 邮件通道，改为在本地数据目录生成一次性重置码。
// 能打开数据目录读取重置码，说明操作者拥有本机数据（与数据库同级）的访问权限。
import { useState } from "react";
import { Check, Copy, FolderOpen, KeyRound, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import type {
  OpenResetFolderResult,
  PasswordResetChallengeResult,
  PasswordResetInput,
  PasswordResetResult,
} from "@/lib/contract/auth";
import { isValidAccount } from "@/lib/account";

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
        {/* 关闭即卸载，重新打开时回到第一步并清空输入 */}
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
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [challenge, setChallenge] = useState<{ filePath: string; expiresAt: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestCode = async () => {
    const value = account.trim();
    if (!isValidAccount(value)) {
      setError("账号需为手机号（11 位）或邮箱");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await invoke<PasswordResetChallengeResult>(
        Channel.authRequestPasswordReset,
        { account: value }
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setChallenge({ filePath: result.filePath, expiresAt: result.expiresAt });
      setCode("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("重置码已生成，请到数据目录查看");
    } catch {
      setError("重置服务不可用，请确认桌面客户端已启动");
    } finally {
      setPending(false);
    }
  };

  const copyPath = async () => {
    if (!challenge) return;
    try {
      await navigator.clipboard.writeText(challenge.filePath);
      toast.success("文件路径已复制");
    } catch {
      toast.error("复制失败，请手动记录路径");
    }
  };

  const openFolder = async () => {
    try {
      const result = await invoke<OpenResetFolderResult>(Channel.authOpenResetFolder);
      if (!result.ok) toast.error(result.error);
    } catch {
      toast.error("无法打开数据目录");
    }
  };

  const submitReset = async () => {
    if (!/^\d{6}$/.test(code.trim())) {
      setError("请输入 6 位数字重置码");
      return;
    }
    if (newPassword.length < 6) {
      setError("新密码至少 6 位");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await invoke<PasswordResetResult>(Channel.authResetPassword, {
        account: account.trim(),
        code: code.trim(),
        newPassword,
        confirmPassword,
      } satisfies PasswordResetInput);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success("密码已重置，请使用新密码登录");
      onClose();
    } catch {
      setError("重置服务不可用，请确认桌面客户端已启动");
    } finally {
      setPending(false);
    }
  };

  const expireLabel = challenge
    ? new Date(challenge.expiresAt).toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  return (
    <>
      <DialogHeader>
        <DialogTitle hint="单机版通过本机数据目录验证身份：重置码会写入数据目录文件，打开并读取它即可重设密码">
          忘记密码
        </DialogTitle>
      </DialogHeader>

      {challenge === null ? (
        <div className="space-y-4">
          <p className="text-caption leading-relaxed text-muted-foreground">
            单机版没有短信或邮箱验证。生成重置码后，系统会在本机数据目录写入
            「petera-password-reset.txt」，打开该文件读取 6 位数字，即可设置新密码。
          </p>
          <div>
            <Label htmlFor="forgot-account">登录账号</Label>
            <Input
              id="forgot-account"
              value={account}
              onChange={(event) => {
                setAccount(event.target.value);
                setError(null);
              }}
              placeholder="手机号或邮箱"
              autoComplete="username"
            />
          </div>
          {error ? (
            <p className="text-caption text-destructive" aria-live="polite">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={pending}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button onClick={requestCode} disabled={pending || !account.trim()}>
              {pending ? (
                "生成中…"
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  生成重置码
                </>
              )}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2 rounded-lg bg-secondary/60 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-caption text-muted-foreground">重置码文件</span>
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="text" size="md" onClick={copyPath} title="复制文件路径">
                  <Copy className="h-3.5 w-3.5" />
                  复制路径
                </Button>
                <Button variant="text" size="md" onClick={openFolder} title="打开数据目录">
                  <FolderOpen className="h-3.5 w-3.5" />
                  打开目录
                </Button>
              </div>
            </div>
            <p className="break-all font-mono text-[12px] leading-relaxed text-foreground/80">
              {challenge.filePath}
            </p>
            <p className="text-caption text-muted-foreground">
              重置码 10 分钟内有效（至 {expireLabel}）；重置成功后文件会自动删除。
            </p>
          </div>

          <div>
            <Label htmlFor="forgot-code">重置码</Label>
            <Input
              id="forgot-code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(event) => {
                setCode(event.target.value.replace(/\D/g, ""));
                setError(null);
              }}
              placeholder="文件中显示的 6 位数字"
              className="tabular"
              autoFocus
            />
          </div>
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
                placeholder="至少 6 位"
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
          {error ? (
            <p className="text-caption text-destructive" aria-live="polite">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <Button variant="text" onClick={requestCode} disabled={pending}>
              <RefreshCw className="h-4 w-4" />
              重新生成
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose} disabled={pending}>
                <X className="h-4 w-4" />
                取消
              </Button>
              <Button
                onClick={submitReset}
                disabled={
                  pending || code.length !== 6 || newPassword.length < 6 || newPassword !== confirmPassword
                }
              >
                <Check className="h-4 w-4" />
                {pending ? "重置中…" : "重置密码"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
