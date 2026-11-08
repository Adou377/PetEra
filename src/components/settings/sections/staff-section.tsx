"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Plus, Power, RefreshCw, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  createStaff,
  getStaffPermissions,
  listStaff,
  toggleStaffActive,
} from "@/app/(app)/settings/actions";
import type { StaffView } from "@/lib/contract/settings";
import { PERMISSION_DEFS } from "@/lib/contract/settings";
import { StaffPermissionsDialog } from "@/components/settings/staff-permissions";
import { SettingsCard, SettingsSection } from "@/components/settings/settings-form";

const PERM_LABELS: Record<string, string> = Object.fromEntries(
  PERMISSION_DEFS.map((permission) => [permission.key, permission.label])
);

export function StaffSection() {
  return (
    <SettingsSection>
      <StaffPanel />
    </SettingsSection>
  );
}

function StaffPanel() {
  const [staff, setStaff] = useState<StaffView[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [permsMap, setPermsMap] = useState<Map<string, string[]>>(new Map());
  const [permsError, setPermsError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [creating, setCreating] = useState(false);
  const [permTarget, setPermTarget] = useState<{ id: string; name: string } | null>(null);
  const [disableTarget, setDisableTarget] = useState<StaffView | null>(null);
  const [togglePending, setTogglePending] = useState(false);

  const reload = useCallback(() => {
    setListError(null);
    setPermsError(false);
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    listStaff()
      .then((rows) => {
        if (!cancelled) setStaff(rows);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setStaff([]);
        setListError(reason instanceof Error && reason.message ? reason.message : "员工列表加载失败");
      });
    getStaffPermissions()
      .then((rows) => {
        if (cancelled) return;
        const map = new Map<string, string[]>();
        for (const row of rows) map.set(row.userId, row.permissions);
        setPermsMap(map);
      })
      .catch(() => {
        if (!cancelled) setPermsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const setActive = async (target: StaffView, active: boolean) => {
    setTogglePending(true);
    try {
      const result = await toggleStaffActive(target.id, active);
      if (!result.ok) throw new Error(result.error);
      toast.success(active ? `已启用「${target.name}」` : `已停用「${target.name}」`);
      setDisableTarget(null);
      reload();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "更新员工状态失败");
    } finally {
      setTogglePending(false);
    }
  };

  return (
    <>
      <SettingsCard
        title="员工账号"
        description="店员账号由老板创建。停用后该员工无法登录，历史操作记录与服务数据保持不变。"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <span className="text-caption text-muted-foreground">
            {staff === null ? "正在加载员工…" : `共 ${staff.length} 个账号`}
          </span>
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5" />
            新增员工
          </Button>
        </div>

        {listError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-4">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <div className="text-body font-medium">员工列表加载失败</div>
                <p className="text-caption leading-relaxed text-muted-foreground">{listError}</p>
              </div>
            </div>
            <Button variant="outline" size="sm" className="mt-3" onClick={reload}>
              <RefreshCw className="h-3.5 w-3.5" />
              重试
            </Button>
          </div>
        ) : (
          <>
            {permsError ? (
              <div className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-secondary/60 px-3 py-2">
                <span className="text-caption text-muted-foreground">权限信息加载失败，权限列暂不可用。</span>
                <Button variant="ghost" size="xs" onClick={reload}>
                  重试
                </Button>
              </div>
            ) : null}

            <div className="overflow-hidden rounded-lg ring-1 ring-foreground/10">
              <table className="w-full text-body">
                <thead className="text-caption text-muted-foreground">
                  <tr className="border-b border-border/60">
                    <th className="px-4 py-3 text-left font-medium">姓名</th>
                    <th className="px-4 py-3 text-left font-medium">账号</th>
                    <th className="px-4 py-3 text-left font-medium">角色</th>
                    <th className="px-4 py-3 text-left font-medium">权限</th>
                    <th className="px-4 py-3 text-left font-medium">状态</th>
                    <th className="px-4 py-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {staff === null ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-caption text-muted-foreground"
                      >
                        正在加载员工…
                      </td>
                    </tr>
                  ) : staff.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-caption text-muted-foreground"
                      >
                        还没有员工账号，点击「新增员工」创建。
                      </td>
                    </tr>
                  ) : (
                    staff.map((member) => (
                      <tr key={member.id} className="border-b border-border/40 last:border-0">
                        <td className="px-4 py-3">
                          {member.name}
                          {member.phone ? (
                            <span className="ml-2 text-caption text-muted-foreground">
                              {member.phone}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-caption text-muted-foreground">
                          {member.username}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-md px-2 py-0.5 text-caption font-medium ${
                              member.role === "BOSS"
                                ? "bg-primary-soft text-primary"
                                : "bg-secondary text-foreground"
                            }`}
                          >
                            {member.role === "BOSS" ? "老板" : "店员"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {member.role === "BOSS" ? (
                            <span className="text-caption text-muted-foreground">全部</span>
                          ) : (permsMap.get(member.id) ?? []).length === 0 ? (
                            <span className="text-caption text-muted-foreground">未分配</span>
                          ) : (
                            <div className="flex max-w-56 flex-wrap gap-1">
                              {(permsMap.get(member.id) ?? []).slice(0, 4).map((key) => (
                                <span
                                  key={key}
                                  className="rounded bg-secondary px-1.5 py-0.5 text-caption"
                                >
                                  {PERM_LABELS[key] ?? key}
                                </span>
                              ))}
                              {(permsMap.get(member.id) ?? []).length > 4 ? (
                                <span className="rounded bg-secondary px-1.5 py-0.5 text-caption">
                                  +{(permsMap.get(member.id) ?? []).length - 4}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1.5 text-caption ${
                              member.active ? "text-success" : "text-muted-foreground"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                member.active ? "bg-success" : "bg-muted-foreground"
                              }`}
                            />
                            {member.active ? "启用" : "已停用"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={member.role === "BOSS"}
                              onClick={() => setPermTarget({ id: member.id, name: member.name })}
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              权限
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={member.role === "BOSS"}
                              onClick={() => {
                                if (member.active) setDisableTarget(member);
                                else void setActive(member, true);
                              }}
                            >
                              <Power className="h-3.5 w-3.5" />
                              {member.active ? "停用" : "启用"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SettingsCard>

      {permTarget ? (
        <StaffPermissionsDialog
          staffId={permTarget.id}
          staffName={permTarget.name}
          open
          onOpenChange={(open) => {
            if (!open) setPermTarget(null);
          }}
          onSaved={reload}
        />
      ) : null}

      {creating ? (
        <CreateStaffDialog
          open
          onOpenChange={(open) => {
            if (!open) setCreating(false);
          }}
          onCreated={() => {
            setCreating(false);
            reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={disableTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDisableTarget(null);
        }}
        title={disableTarget ? `停用「${disableTarget.name}」？` : "停用员工？"}
        description="停用后该员工将立即无法登录后台，已登录的会话也会失效。"
        confirmLabel="停用账号"
        tone="destructive"
        pending={togglePending}
        onConfirm={() => {
          if (disableTarget) void setActive(disableTarget, false);
        }}
      >
        <ul className="mt-3 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>该员工的账号、权限配置与历史操作记录都会保留。</li>
          <li>如该员工正在当班，请先在收银台完成交班再停用。</li>
          <li>之后可随时重新启用，账号立即可用。</li>
        </ul>
      </ConfirmDialog>
    </>
  );
}

function CreateStaffDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      // 员工账号固定店员角色（老板账号仅首次注册创建）
      const result = await createStaff({ name, username, phone, password, role: "STAFF" });
      if (!result.ok) throw new Error(result.error);
      toast.success("员工账号已创建");
      onCreated();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "创建员工失败");
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>新增员工账号</DialogTitle>
          <DialogDescription>
            创建后员工可登录后台；默认不开放经营数据与系统设置，可在「权限」中逐项开启。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label htmlFor="staff-name">姓名</Label>
            <Input
              id="staff-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="员工姓名"
            />
          </div>
          <div>
            <Label htmlFor="staff-username">账号（手机号或邮箱）</Label>
            <Input
              id="staff-username"
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="手机号（11 位）或邮箱"
            />
          </div>
          <div>
            <Label htmlFor="staff-phone">手机号（选填）</Label>
            <Input
              id="staff-phone"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="选填"
            />
          </div>
          <div>
            <Label htmlFor="staff-password">初始密码</Label>
            <Input
              id="staff-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="至少 6 位"
            />
          </div>
          {error ? (
            <p className="text-caption text-destructive" aria-live="polite">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              <X className="h-4 w-4" />
              取消
            </Button>
            <Button
              onClick={submit}
              disabled={pending || !name.trim() || !username.trim() || password.length < 6}
            >
              <Check className="h-4 w-4" />
              {pending ? "创建中…" : "创建账号"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
