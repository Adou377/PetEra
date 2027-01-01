"use client";

// 数据与隐私（P5-2）：租户/个人数据导出与删除通道，操作均写 AuditLog。
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TextLink } from "@/components/ui/text-link";
import { Input } from "@/components/ui/input";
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
import { settingsSectionHref } from "@/components/settings/settings-nav";
import { useAuth } from "@/providers/auth-provider";
import type { DeleteResult, ExportResult } from "@/lib/contract/compliance";

function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function DataPrivacySection() {
  const { mode, cloudSignOut } = useAuth();
  const [pending, setPending] = useState(false);
  const [deleteTenantOpen, setDeleteTenantOpen] = useState(false);
  const [confirmStoreName, setConfirmStoreName] = useState("");
  const [accountDeleteOpen, setAccountDeleteOpen] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState("");

  if (mode !== "CLOUD") return null;

  const handleExportAccount = async () => {
    setPending(true);
    try {
      const res = await invoke<ExportResult>(Channel.accountExportData);
      if (!res.ok) {
        toast.error(res.error ?? "账号数据导出失败");
        return;
      }
      downloadJson(`petera-account-${Date.now()}.json`, res.data);
      toast.success("账号资料已导出");
    } finally {
      setPending(false);
    }
  };

  const handleExportTenant = async () => {
    setPending(true);
    try {
      const res = await invoke<ExportResult>(Channel.tenantExportData);
      if (!res.ok) {
        toast.error(res.error ?? "门店数据导出失败");
        return;
      }
      downloadJson(`petera-store-${Date.now()}.json`, res.data);
      toast.success("门店业务数据已导出");
    } finally {
      setPending(false);
    }
  };

  const handleDeleteTenant = async () => {
    setPending(true);
    try {
      const res = await invoke<DeleteResult>(Channel.tenantDeleteData, {
        confirmStoreName,
      });
      if (!res.ok) {
        toast.error(res.error ?? "删除失败");
        return;
      }
      toast.success("门店数据已删除");
      setDeleteTenantOpen(false);
      await cloudSignOut();
    } finally {
      setPending(false);
    }
  };

  const handleDeleteAccount = async () => {
    setPending(true);
    try {
      const res = await invoke<DeleteResult>(Channel.accountDelete, {
        confirmPassword,
      });
      if (!res.ok) {
        toast.error(res.error ?? "注销失败");
        return;
      }
      toast.success("账号已注销");
      setAccountDeleteOpen(false);
      await cloudSignOut();
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="mt-8 space-y-4">
      <div>
        <h3 className="text-body font-semibold">数据与隐私</h3>
        <p className="mt-1 text-caption text-muted-foreground">
          个人信息按最小必要采集，导出与删除操作均记入
          <TextLink href={settingsSectionHref("audit")} className="mx-1">
            审计日志
          </TextLink>
          。详见
          <TextLink href="/legal/privacy" className="mx-1">个人信息处理告知</TextLink>
          与
          <TextLink href="/legal/terms" className="mx-1">服务协议</TextLink>。
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" loading={pending} loadingLabel="导出中…" onClick={handleExportAccount}>
          导出我的账号资料
        </Button>
        <Button variant="outline" loading={pending} loadingLabel="导出中…" onClick={handleExportTenant}>
          导出本店业务数据
        </Button>
        <Button variant="outline" danger onClick={() => setDeleteTenantOpen(true)}>
          删除门店数据
        </Button>
        <Button variant="outline" danger onClick={() => setAccountDeleteOpen(true)}>
          注销账号
        </Button>
      </div>

      <Dialog open={deleteTenantOpen} onOpenChange={setDeleteTenantOpen}>
        <DialogContent size="form">
          <DialogHeader>
            <DialogTitle>删除门店全部数据</DialogTitle>
          </DialogHeader>
          <p className="text-caption leading-relaxed text-muted-foreground">
            此操作不可恢复：将清空本店会员、订单、储值、库存、寄养、预约等全部业务数据并注销门店。
          </p>
          <Input
            placeholder="请输入完整门店名称以确认"
            value={confirmStoreName}
            onChange={(e) => setConfirmStoreName(e.target.value)}
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDeleteTenantOpen(false)}>取消</Button>
            <Button
              danger
              loading={pending}
              loadingLabel="删除中…"
              disabled={!confirmStoreName.trim()}
              onClick={handleDeleteTenant}
            >
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={accountDeleteOpen} onOpenChange={setAccountDeleteOpen}>
        <DialogContent size="form">
          <DialogHeader>
            <DialogTitle>注销账号</DialogTitle>
          </DialogHeader>
          <p className="text-caption leading-relaxed text-muted-foreground">
            注销后将清除登录凭据、吊销全部会话并移除成员关系；若你仍是某门店唯一老板，需先邀请其他老板或删除门店数据。
          </p>
          <Input
            type="password"
            placeholder="请输入当前密码确认"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setAccountDeleteOpen(false)}>取消</Button>
            <Button
              danger
              loading={pending}
              loadingLabel="注销中…"
              disabled={!confirmPassword}
              onClick={handleDeleteAccount}
            >
              确认注销
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
