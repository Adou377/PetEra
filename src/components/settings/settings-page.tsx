"use client";

import { useEffect, useState, useTransition } from "react";
import { Check, SlidersHorizontal, Users, Plus, Power, Trash2, Database, Bell, BadgePercent, ShieldCheck, ScrollText, X } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  getSettings,
  updateBillingRules,
  updatePrefs,
  listStaff,
  createStaff,
  toggleStaffActive,
  runExpirePoints,
} from "@/app/(app)/settings/actions";
import type { StaffView } from "@/app/(app)/settings/actions";
import { StoragePanel } from "@/components/settings/storage-panel";
import { StaffPermissionsDialog } from "@/components/settings/staff-permissions";
import { AuditLogPanel } from "@/components/settings/audit-log-panel";

export function SettingsPage() {
  return (
    <div className="space-y-6">
      <Tabs defaultValue="billing">
        <TabsList stretch="responsive">
          <TabsTrigger value="billing">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            计费规则
          </TabsTrigger>
          <TabsTrigger value="staff">
            <Users className="h-3.5 w-3.5" />
            员工账号
          </TabsTrigger>
          <TabsTrigger value="prefs">
            <Bell className="h-3.5 w-3.5" />
            偏好设置
          </TabsTrigger>
          <TabsTrigger value="storage">
            <Database className="h-3.5 w-3.5" />
            数据存储
          </TabsTrigger>
          <TabsTrigger value="audit">
            <ScrollText className="h-3.5 w-3.5" />
            审计日志
          </TabsTrigger>
        </TabsList>

        <TabsContent value="billing" className="mt-4">
          <BillingForm />
        </TabsContent>
        <TabsContent value="staff" className="mt-4">
          <StaffPanel />
        </TabsContent>
        <TabsContent value="prefs" className="mt-4">
          <PrefsForm />
        </TabsContent>
        <TabsContent value="storage" className="mt-4">
          <StoragePanel />
        </TabsContent>
        <TabsContent value="audit" className="mt-4">
          <AuditLogPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ============ 计费规则 ============

function BillingForm() {
  const [pointsPerYuan, setPointsPerYuan] = useState("1");
  const [validMonths, setValidMonths] = useState("12");
  const [deposit, setDeposit] = useState("0");
  const [loaded, setLoaded] = useState(false);
  const [pending, startTransition] = useTransition();
  const [expiring, setExpiring] = useState(false);

  useEffect(() => {
    getSettings().then((s) => {
      setPointsPerYuan(String(s.billing.pointsPerYuan));
      setValidMonths(String(s.billing.pointsValidMonths));
      setDeposit(s.billing.boardingDefaultDeposit.toFixed(2));
      setLoaded(true);
    });
  }, []);

  const save = () => {
    const ppy = parseInt(pointsPerYuan, 10);
    const vm = parseInt(validMonths, 10);
    const dep = Math.round(parseFloat(deposit || "0") * 100) / 100;
    if (Number.isNaN(ppy) || ppy < 1) return toast.error("积分赠送比例需为正整数");
    if (Number.isNaN(vm) || vm < 1) return toast.error("积分有效期需为正整数");
    if (Number.isNaN(dep) || dep < 0) return toast.error("寄养默认押金需为非负");

    startTransition(async () => {
      const r = await updateBillingRules({
        pointsPerYuan: ppy,
        pointsValidMonths: vm,
        boardingDefaultDeposit: dep,
      });
      if (r.ok) toast.success("计费规则已保存");
      else toast.error(r.error);
    });
  };

  const cleanExpired = () => {
    setExpiring(true);
    startTransition(async () => {
      const r = await runExpirePoints();
      setExpiring(false);
      if (r.ok) {
        if (r.points > 0) {
          toast.success(`已清理 ${r.batches} 个批次、${r.points} 积分`);
        } else {
          toast.success("没有过期积分需要清理");
        }
      } else {
        toast.error(r.error);
      }
    });
  };

  if (!loaded) return <SettingsSkeleton />;

  return (
    <div className="max-w-xl space-y-6">
      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="space-y-4">
          <div>
            <Label>积分赠送比例（每 1 元 = N 积分）</Label>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              value={pointsPerYuan}
              onChange={(e) => setPointsPerYuan(e.target.value)}
              className="tabular"
            />
          </div>
          <div>
            <Label>积分有效期（月）</Label>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              value={validMonths}
              onChange={(e) => setValidMonths(e.target.value)}
              className="tabular"
            />
            <p className="mt-1 text-caption text-muted-foreground">
              新获得的积分按此月数滚动到期（默认 12 个月）
            </p>
          </div>
          <div>
            <Label>寄养默认押金（元）</Label>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              value={deposit}
              onChange={(e) => setDeposit(e.target.value)}
              className="tabular"
            />
          </div>
          <div className="flex justify-end">
            <Button onClick={save} disabled={pending}>
              <Check className="h-4 w-4" />
              {pending ? "保存中…" : "保存"}
            </Button>
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-body font-medium">积分过期清理</div>
            <p className="mt-1 text-caption text-muted-foreground">
              立即扫描并清零已到期的积分批次（每日部署启动时也会自动执行）
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={cleanExpired}
            disabled={expiring}
            className="shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {expiring ? "清理中…" : "立即清理"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ============ 员工账号 ============

function StaffPanel() {
  const [staff, setStaff] = useState<StaffView[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // P1-E：权限
  const [permsMap, setPermsMap] = useState<Map<string, string[]>>(new Map());
  const [permTarget, setPermTarget] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    listStaff().then(setStaff).catch(() => setStaff(null));
  }, [reloadKey]);

  // P1-E：加载全部员工权限
  useEffect(() => {
    import("@/app/(app)/settings/actions")
      .then(({ getStaffPermissions }) => getStaffPermissions())
      .then((rows) => {
        const map = new Map<string, string[]>();
        for (const r of rows) map.set(r.userId, r.permissions);
        setPermsMap(map);
      })
      .catch(() => setPermsMap(new Map()));
  }, [reloadKey]);

  const PERM_LABELS: Record<string, string> = {
    "inventory.manage": "库存管理",
    "inventory.stocktake": "库存盘点",
    "finance.expense": "费用管理",
    "finance.report": "利润报表",
    "marketing.coupon": "营销发券",
    "member.balance": "会员储值",
    "order.refund": "订单退款",
    "settings.manage": "系统设置",
  };

  return (
    <div className="max-w-3xl">
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" />
          新增员工
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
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
            {!staff ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-caption text-muted-foreground">
                  加载中…
                </td>
              </tr>
            ) : staff.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-caption text-muted-foreground">
                  暂无员工账号
                </td>
              </tr>
            ) : (
              staff.map((s) => (
                <tr key={s.id} className="border-b border-border/40 last:border-0">
                  <td className="px-4 py-3">
                    {s.name}
                    {s.phone && (
                      <span className="ml-2 text-caption text-muted-foreground">{s.phone}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-caption text-muted-foreground">{s.username}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-md px-2 py-0.5 text-caption font-medium ${
                        s.role === "BOSS" ? "bg-primary-soft text-primary" : "bg-secondary text-foreground"
                      }`}
                    >
                      {s.role === "BOSS" ? "老板" : "店员"}
                    </span>
                  </td>
                  {/* P1-E：权限列 */}
                  <td className="px-4 py-3">
                    {s.role === "BOSS" ? (
                      <span className="text-caption text-muted-foreground">全部</span>
                    ) : (permsMap.get(s.id) ?? []).length === 0 ? (
                      <span className="text-caption text-muted-foreground">—</span>
                    ) : (
                      <div className="flex max-w-56 flex-wrap gap-1">
                        {(permsMap.get(s.id) ?? []).slice(0, 4).map((k) => (
                          <span key={k} className="rounded bg-secondary px-1.5 py-0.5 text-caption">
                            {PERM_LABELS[k] ?? k}
                          </span>
                        ))}
                        {(permsMap.get(s.id) ?? []).length > 4 && (
                          <span className="rounded bg-secondary px-1.5 py-0.5 text-caption">
                            +{(permsMap.get(s.id) ?? []).length - 4}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 text-caption ${
                        s.active ? "text-success" : "text-muted-foreground"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          s.active ? "bg-success" : "bg-muted-foreground"
                        }`}
                      />
                      {s.active ? "启用" : "停用"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {/* P1-E：权限设置 */}
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={s.role === "BOSS"}
                        onClick={() => setPermTarget({ id: s.id, name: s.name })}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        权限
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={s.role === "BOSS"}
                        onClick={() => {
                          toggleStaffActive(s.id, !s.active).then((r) => {
                            if (r.ok) {
                              toast.success(s.active ? "已停用" : "已启用");
                              setReloadKey((k) => k + 1);
                            } else {
                              toast.error(r.error);
                            }
                          });
                        }}
                      >
                        <Power className="h-3.5 w-3.5" />
                        {s.active ? "停用" : "启用"}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {permTarget && (
        <StaffPermissionsDialog
          staffId={permTarget.id}
          staffName={permTarget.name}
          open={true}
          onOpenChange={(v) => !v && setPermTarget(null)}
          onSaved={() => setReloadKey((k) => k + 1)}
        />
      )}

      {creating && (
        <CreateStaffDialog
          open={creating}
          onOpenChange={(v) => !v && setCreating(false)}
          onCreated={() => {
            setCreating(false);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}

function CreateStaffDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [pending, startTransition] = useTransition();

  const submit = () => {
    startTransition(async () => {
      // 员工账号固定店员角色（老板账号仅首次注册创建）
      const r = await createStaff({ name, username, phone, password, role: "STAFF" });
      if (r.ok) {
        toast.success("员工已创建");
        onCreated();
      } else {
        toast.error(r.error);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>新增员工账号</DialogTitle>
          <DialogDescription>创建后可登录后台，店员默认不可查看经营数据与设置</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>姓名</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="员工姓名" />
          </div>
          <div>
            <Label>账号（手机号或邮箱）</Label>
            <Input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="手机号（11 位）或邮箱"
            />
          </div>
          <div>
            <Label>手机号（选填）</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="选填" />
          </div>
          <div>
            <Label>初始密码</Label>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 6 位" />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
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

function SettingsSkeleton() {
  return (
    <div className="h-48 animate-pulse rounded-xl bg-card ring-1 ring-foreground/10" />
  );
}

// ============ 偏好设置（智能提醒 / 收银权限） ============

function PrefsForm() {
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [allowManualDiscount, setAllowManualDiscount] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    getSettings().then((s) => {
      setReminderEnabled(s.prefs.reminderEnabled);
      setAllowManualDiscount(s.prefs.allowManualDiscount);
      setLoaded(true);
    });
  }, []);

  const saveReminder = (next: boolean) => {
    setReminderEnabled(next);
    startTransition(async () => {
      const r = await updatePrefs({ reminderEnabled: next });
      if (r.ok) toast.success(next ? "智能提醒已开启" : "智能提醒已关闭");
      else toast.error(r.error);
    });
  };

  const saveDiscount = (next: boolean) => {
    setAllowManualDiscount(next);
    startTransition(async () => {
      const r = await updatePrefs({ allowManualDiscount: next });
      if (r.ok) toast.success(next ? "店员手动折扣/抹零已开启" : "店员手动折扣/抹零已关闭");
      else toast.error(r.error);
    });
  };

  if (!loaded) return <SettingsSkeleton />;

  return (
    <div className="max-w-xl space-y-6">
      <div className="flex items-center justify-between gap-4 rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div>
          <div className="flex items-center gap-2 text-body font-medium">
            <Bell className="h-4 w-4 text-muted-foreground" />
            智能提醒
          </div>
          <p className="mt-1 text-caption text-muted-foreground">
            启动时自动扫描会员生日（未来 7 天）、疫苗到期（前 7 天）、寄养到期（前 1 天）与库存预警。关闭后不再生成新提醒，已有提醒保留。
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={reminderEnabled}
          disabled={pending}
          onClick={() => saveReminder(!reminderEnabled)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
            reminderEnabled ? "bg-primary" : "bg-muted-foreground/30"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              reminderEnabled ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </button>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-xl bg-card p-6 ring-1 ring-foreground/10">
        <div>
          <div className="flex items-center gap-2 text-body font-medium">
            <BadgePercent className="h-4 w-4 text-muted-foreground" />
            店员手动折扣/抹零
          </div>
          <p className="mt-1 text-caption text-muted-foreground">
            开启后，店员（STAFF）可在收银台对单行手动改折扣、对整单抹零；店主（BOSS）始终拥有该权限。关闭后店员端不显示入口，提交的折扣/抹零也会被服务端忽略。
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={allowManualDiscount}
          disabled={pending}
          onClick={() => saveDiscount(!allowManualDiscount)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
            allowManualDiscount ? "bg-primary" : "bg-muted-foreground/30"
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              allowManualDiscount ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </button>
      </div>
    </div>
  );
}
