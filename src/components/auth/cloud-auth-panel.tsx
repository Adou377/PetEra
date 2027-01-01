"use client";

// 云端模式入口（浏览器 + 桌面端）：登录 / 注册并开店 / 门店选择 / 邀请激活。
// 认证成功即进入云端模式；不再在认证后询问「选择使用方式」（本机绑定在本机模式入口 /login 内完成）。
import { useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SizeTransition } from "@/components/ui/size-transition";
import { toast } from "sonner";
import { useAuth } from "@/providers/auth-provider";
import { CloudIdentityForm } from "@/components/auth/cloud-identity-form";
import { LegalDialog } from "@/components/legal/legal-dialog";
import type { LegalDocKey } from "@/components/legal/legal-document";
import type { InvitationPreview, SmsPurpose } from "@/lib/contract/tenant";
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";

export function CloudAuthPanel() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    sendCloudSmsCode,
    selectStore,
    pendingStoreSelect,
    acceptInvitation,
    cloudUser,
  } = useAuth();

  const inviteKey = searchParams.get("invite") ?? "";
  const initialTab = searchParams.get("tab") === "register" ? "register" : "login";
  const handleTabChange = (tab: "login" | "register") => {
    const params = new URLSearchParams(searchParams.toString());
    if (tab === "register") params.set("tab", "register");
    else params.delete("tab");
    const qs = params.toString();
    router.replace(`/cloud${qs ? `?${qs}` : ""}`, { scroll: false });
  };
  const [pending, setPending] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [invite, setInvite] = useState<InvitationPreview | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocKey | null>(null);
  // 邀请激活
  const [invPhone, setInvPhone] = useState("");
  const [invCode, setInvCode] = useState("");
  const [invName, setInvName] = useState("");
  const [invPassword, setInvPassword] = useState("");

  useEffect(() => {
    if (!inviteKey) return;
    let alive = true;
    invoke<InvitationPreview>(Channel.invitationPreview, { inviteKey })
      .then((res) => {
        if (!alive) return;
        if (res.ok) setInvite(res);
        else {
          setInvite(null);
          setInviteError(res.error ?? "邀请无效或已失效，请联系门店老板重新邀请");
        }
      })
      .catch(() => {
        if (alive) setInviteError("邀请无效或已失效，请联系门店老板重新邀请");
      });
    return () => {
      alive = false;
    };
  }, [inviteKey]);

  // 云端会话已就绪（登录/注册/选店/邀请成功）即进入云端模式
  useEffect(() => {
    if (cloudUser && !pendingStoreSelect) router.replace("/");
  }, [cloudUser, pendingStoreSelect, router]);

  const requestCode = async (
    phone: string,
    purpose: SmsPurpose,
    targetInviteKey?: string
  ) => {
    setPending(true);
    try {
      // P1-3：邀请激活走专用通道 invitation:sendCode（后端按 inviteKey 解析邀请主键 inv.id 落库），
      // 不能把 inviteKey 当作 invitationId 传给通用短信通道。
      const res =
        purpose === "INVITE_ACCEPT" && targetInviteKey
          ? await invoke<{ ok: boolean; devCode?: string; error?: string }>(
              Channel.invitationSendCode,
              { inviteKey: targetInviteKey, phone }
            )
          : await sendCloudSmsCode({ phone, purpose, invitationId: targetInviteKey });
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

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      const res = await acceptInvitation({
        inviteKey,
        phone: invPhone,
        code: invCode,
        name: invName || undefined,
        password: invPassword || undefined,
      });
      if (res.ok) {
        router.push("/");
      } else if (!res.needStoreSelect) {
        toast.error(res.error ?? "激活失败");
      }
    } finally {
      setPending(false);
    }
  };

  const inlineLinkClass =
    "inline cursor-pointer align-baseline text-caption text-primary-ink underline underline-offset-2 hover:no-underline";

  let content: ReactNode;

  if (pendingStoreSelect) {
    // 多店选择：未选定前禁止访问业务数据
    content = (
      <div className="space-y-4">
        <h2 className="text-title font-semibold">选择要进入的门店</h2>
        <p className="text-body text-muted-foreground">同一账号可管理多家门店，数据互不可见。</p>
        <div className="space-y-2">
          {pendingStoreSelect.stores.map((s) => (
            <Button
              key={s.id}
              variant="outline"
              fullWidth
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  const res = await selectStore(s.id);
                  if (res.ok) router.push("/");
                  else if (!res.needStoreSelect) toast.error(res.error ?? "选择门店失败");
                } finally {
                  setPending(false);
                }
              }}
            >
              {s.name}
            </Button>
          ))}
        </div>
      </div>
    );
  } else if (cloudUser) {
    content = (
      <p className="text-center text-body text-muted-foreground" aria-busy="true">
        正在进入门店…
      </p>
    );
  } else if (inviteKey && inviteError) {
    // 邀请激活落地页：无效 / 失效邀请给出明确提示，不渲染空白页（P3-16）
    content = (
      <div role="alert" className="space-y-3 text-center">
        <h2 className="text-title font-semibold">邀请无效或已失效</h2>
        <p className="text-body text-muted-foreground">{inviteError}</p>
        <Button variant="outline" fullWidth onClick={() => router.push("/cloud")}>
          前往登录 / 注册
        </Button>
      </div>
    );
  } else if (inviteKey && !invite) {
    content = (
      <p className="text-center text-body text-muted-foreground" aria-busy="true">
        正在校验邀请…
      </p>
    );
  } else if (inviteKey && invite) {
    if (!invite.ok) {
      content = (
        <div role="alert" className="space-y-3 text-center">
          <h2 className="text-title font-semibold">邀请无效或已失效</h2>
          <p className="text-body text-muted-foreground">{invite.error}</p>
          <Button variant="outline" fullWidth onClick={() => router.push("/cloud")}>
            前往登录 / 注册
          </Button>
        </div>
      );
    } else if (invite.status !== "VALID") {
      content = (
        <div className="space-y-3 text-center">
          <h2 className="text-title font-semibold">邀请已失效</h2>
          <p className="text-body text-muted-foreground">
            {invite.status === "ACCEPTED" ? "该邀请已被使用" : "邀请已失效，请联系门店老板重新邀请"}
          </p>
        </div>
      );
    } else {
      content = (
        <form onSubmit={handleAccept} className="space-y-3">
          <div className="space-y-1">
            <h2 className="text-title font-semibold">接受老板邀请</h2>
            <p className="text-body text-muted-foreground">
              {invite.inviterName} 邀请你加入「{invite.storeName}」成为门店老板，可管理该门店全部业务与成员。
            </p>
            {invite.smsSignName && (
              <p className="text-caption text-muted-foreground">
                验证码短信来自平台赠送签名「{invite.smsSignName}」，非「宠纪」；请核对邀请手机号 {invite.phoneMasked}。
              </p>
            )}
          </div>
          <Input placeholder="受邀手机号（需与邀请一致）" value={invPhone} onChange={(e) => setInvPhone(e.target.value)} />
          <div className="flex gap-2">
            <Input placeholder="短信验证码" value={invCode} onChange={(e) => setInvCode(e.target.value)} />
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => requestCode(invPhone, "INVITE_ACCEPT", inviteKey)}
            >
              获取验证码
            </Button>
          </div>
          {process.env.NODE_ENV !== "production" && devCode && (
            <div className="rounded-md bg-secondary px-3 py-2 text-caption" data-testid="dev-code-hint">
              测试环境验证码：{devCode}
            </div>
          )}
          {!invite.userExists && (
            <>
              <Input placeholder="你的姓名（1~30 字）" value={invName} onChange={(e) => setInvName(e.target.value)} />
              <Input
                type="password"
                placeholder="设置密码（≥8 位，含字母与数字）"
                value={invPassword}
                onChange={(e) => setInvPassword(e.target.value)}
              />
            </>
          )}
          <p className="text-caption text-muted-foreground">
            验证码仅证明手机号归属；加入门店成为老板的授权范围由邀请人确认，操作将记入审计日志（
            <Button
              type="button"
              variant="link"
              bareContent
              className={inlineLinkClass}
              onClick={() => setLegalDoc("privacy")}
            >
              个人信息处理告知
            </Button>
            ）。
          </p>
          <Button type="submit" size="lg" fullWidth loading={pending} loadingLabel="激活中…">
            接受邀请并进入门店
          </Button>
        </form>
      );
    }
  } else {
    content = (
      <CloudIdentityForm
        variant="cloud"
        initialTab={initialTab}
        onTabChange={handleTabChange}
        onAuthenticated={() => router.push("/")}
      />
    );
  }

  return (
    <>
      <SizeTransition>{content}</SizeTransition>
      <LegalDialog
        doc={legalDoc}
        open={legalDoc !== null}
        onOpenChange={(open) => {
          if (!open) setLegalDoc(null);
        }}
      />
    </>
  );
}
