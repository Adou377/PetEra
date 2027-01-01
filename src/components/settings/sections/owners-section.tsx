"use client";

// 成员与权限区块（FR-03 / FR-04 / FR-05）：仅云端多租户模式显示，挂在「门店与账号」子页内。
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextLink } from "@/components/ui/text-link";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { invoke } from "@/lib/ipc/client";
import { Channel } from "@/lib/ipc/channels";
import { buildInviteUrl } from "@/lib/public-url";
import { settingsSectionHref } from "@/components/settings/settings-nav";
import { useAuth } from "@/providers/auth-provider";
import type {
  CloudAuthResult,
  CreateInvitationResult,
  CreateStoreInput,
  StoreInvitationItem,
  StoreMemberItem,
} from "@/lib/contract/tenant";

function InviteLinkBlock({ inviteKey, note }: { inviteKey: string; note?: string }) {
  const inviteUrl = buildInviteUrl(inviteKey);
  return (
    <div className="rounded-lg bg-secondary/70 px-3 py-2 text-caption">
      {inviteUrl ? (
        <>
          <div>{note ?? "邀请链接（30 天有效，请发给受邀人）："}</div>
          <code className="mt-1 block break-all text-foreground">{inviteUrl}</code>
        </>
      ) : (
        <>
          <div>邀请码（30 天有效，请发给受邀人）：</div>
          <code className="mt-1 block break-all text-foreground">{inviteKey}</code>
          <p className="mt-1 text-muted-foreground">
            当前未配置公开网页地址：请受邀人在浏览器打开网页版后访问 /cloud?invite=邀请码，或由管理员配置 NEXT_PUBLIC_APP_URL 生成完整链接。
          </p>
        </>
      )}
    </div>
  );
}

export function OwnersSection() {
  const { mode, cloudUser, adoptCloudSession } = useAuth();
  const [members, setMembers] = useState<StoreMemberItem[]>([]);
  const [invitations, setInvitations] = useState<StoreInvitationItem[]>([]);
  const [invitePhone, setInvitePhone] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteResult, setInviteResult] = useState<CreateInvitationResult | null>(null);
  const [removeTarget, setRemoveTarget] = useState<StoreMemberItem | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<StoreInvitationItem | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newStoreName, setNewStoreName] = useState("");
  const [pending, setPending] = useState(false);

  const loadInvitations = useCallback(async () => {
    try {
      const res = await invoke<StoreInvitationItem[]>(Channel.ownerInviteList);
      setInvitations(Array.isArray(res) ? res : []);
    } catch {
      // 邀请列表加载失败不阻断成员管理
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await invoke<StoreMemberItem[]>(Channel.ownerList);
      setMembers(res);
    } catch {
      toast.error("成员列表加载失败");
    }
    await loadInvitations();
  }, [loadInvitations]);

  useEffect(() => {
    if (mode !== "CLOUD") return;
    let alive = true;
    invoke<StoreMemberItem[]>(Channel.ownerList)
      .then((res) => {
        if (alive) setMembers(res);
      })
      .catch(() => {
        if (alive) toast.error("成员列表加载失败");
      });
    invoke<StoreInvitationItem[]>(Channel.ownerInviteList)
      .then((res) => {
        if (alive) setInvitations(Array.isArray(res) ? res : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mode, cloudUser?.storeId]);

  if (mode !== "CLOUD") return null;

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      const res = await invoke<CreateInvitationResult>(Channel.ownerInvite, {
        phone: invitePhone,
        name: inviteName.trim() || undefined,
      });
      if (!res.ok) {
        toast.error(res.error ?? "邀请失败");
        return;
      }
      setInviteResult(res);
      setInvitePhone("");
      setInviteName("");
      toast.success("邀请已创建，30 天内有效");
      void load();
    } finally {
      setPending(false);
    }
  };

  const handleRevokeInvitation = async () => {
    if (!revokeTarget) return;
    setPending(true);
    try {
      const res = await invoke<{ ok: boolean; error?: string }>(Channel.ownerInviteRevoke, {
        id: revokeTarget.id,
      });
      if (!res.ok) toast.error(res.error ?? "撤销失败");
      else {
        toast.success("已撤销该邀请");
        void loadInvitations();
      }
    } finally {
      setPending(false);
      setRevokeTarget(null);
    }
  };

  const handleRemove = async () => {
    if (!removeTarget) return;
    setPending(true);
    try {
      const res = await invoke<{ ok: boolean; error?: string }>(Channel.ownerRemove, {
        userId: removeTarget.userId,
      });
      if (!res.ok) toast.error(res.error ?? "移除失败");
      else {
        toast.success("已移除该老板");
        void load();
      }
    } finally {
      setPending(false);
      setRemoveTarget(null);
    }
  };

  const handleCreateStore = async () => {
    setPending(true);
    try {
      const res = await invoke<CloudAuthResult>(
        Channel.storeCreate,
        { name: newStoreName.trim() } satisfies CreateStoreInput
      );
      if (!res.ok) {
        toast.error(res.error ?? "新建门店失败");
        return;
      }
      setCreateOpen(false);
      setNewStoreName("");
      // store:create 已签发绑定新门店的会话；直接采纳，避免再调 store:switch 产生孤儿会话
      adoptCloudSession(res);
      toast.success("新门店已创建");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-body font-semibold">成员与权限</h3>
        <p className="mt-1 text-caption text-muted-foreground">
          当前门店老板可管理全部业务与成员；移除操作会记入
          <TextLink href={settingsSectionHref("audit")} className="mx-1">
            审计日志
          </TextLink>
          。
        </p>
      </div>

      <div className="space-y-2">
        {members.map((m) => {
          const isSelf = m.userId === cloudUser?.id;
          const disabled = members.length <= 1 || isSelf;
          const title = isSelf
            ? "不能移除当前登录的老板本人"
            : members.length <= 1
              ? "门店必须至少保留一名老板"
              : "移除该老板";
          return (
            <div
              key={m.userId}
              className="flex items-center justify-between rounded-lg border border-border/60 bg-background px-3 py-2"
            >
              <div className="min-w-0">
                <div className="truncate text-body font-medium">{m.name}</div>
                <div className="truncate text-caption text-muted-foreground">
                  老板 · {m.phone ?? "未绑定手机号"}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                danger
                disabled={disabled}
                title={title}
                onClick={() => setRemoveTarget(m)}
              >
                移除
              </Button>
            </div>
          );
        })}
      </div>

      <form onSubmit={handleInvite} className="space-y-2">
        <div className="text-caption font-medium">邀请共管老板</div>
        <div className="flex flex-wrap gap-2">
          <Input
            placeholder="受邀手机号（11 位）"
            value={invitePhone}
            onChange={(e) => setInvitePhone(e.target.value)}
            className="w-48"
          />
          <Input
            placeholder="姓名（选填）"
            value={inviteName}
            onChange={(e) => setInviteName(e.target.value)}
            className="w-36"
          />
          <Button type="submit" variant="outline" loading={pending} loadingLabel="创建中…">
            创建邀请
          </Button>
          <Button type="button" variant="outline" onClick={() => setCreateOpen(true)}>
            新建门店
          </Button>
        </div>
        <p className="text-caption text-muted-foreground">
          创建邀请不会发送短信；请把邀请链接发给受邀人，由对方用受邀手机号完成短信校验后加入本店成为老板。
        </p>
        {inviteResult?.ok && <InviteLinkBlock inviteKey={inviteResult.inviteKey} />}
      </form>

      {invitations.length > 0 && (
        <div className="space-y-2">
          <div className="text-caption font-medium">待接受的邀请</div>
          {invitations.map((inv) => (
            <div
              key={inv.id}
              className="space-y-2 rounded-lg border border-border/60 bg-background px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 text-caption">
                  <div className="truncate font-medium text-foreground">
                    {inv.phoneMasked}
                    {inv.name ? ` · ${inv.name}` : ""}
                  </div>
                  <div className="truncate text-muted-foreground">
                    有效至 {new Date(inv.expiresAt).toLocaleString("zh-CN")}
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  danger
                  disabled={pending}
                  title="撤销该邀请"
                  onClick={() => setRevokeTarget(inv)}
                >
                  撤销
                </Button>
              </div>
              <InviteLinkBlock inviteKey={inv.inviteKey} note="邀请链接：" />
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
        title="移除共管老板"
        description={`确认移除「${removeTarget?.name ?? ""}」？移除后其对本店权限与会话立即失效，不影响其其他门店。`}
        confirmLabel="确认移除"
        tone="destructive"
        pending={pending}
        onConfirm={handleRemove}
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title="撤销邀请"
        description={`确认撤销发给「${revokeTarget?.phoneMasked ?? ""}」的邀请？撤销后原邀请链接失效，可重新创建邀请。`}
        confirmLabel="确认撤销"
        tone="destructive"
        pending={pending}
        onConfirm={handleRevokeInvitation}
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent size="form">
          <DialogHeader>
            <DialogTitle>新建门店</DialogTitle>
          </DialogHeader>
          <Input
            placeholder="门店名称（1~30 字）"
            value={newStoreName}
            onChange={(e) => setNewStoreName(e.target.value)}
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button loading={pending} loadingLabel="创建中…" onClick={handleCreateStore}>创建并进入</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
