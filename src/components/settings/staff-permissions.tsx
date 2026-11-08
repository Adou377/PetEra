"use client";

// P1-E：员工细粒度权限设置对话框（勾选权限点，即时生效）
import { useEffect, useState } from "react";
import { Check, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { getStaffPermissions, setStaffPermissions } from "@/app/(app)/settings/actions";
import { PERMISSION_DEFS } from "@/lib/contract/settings";

export function StaffPermissionsDialog({
  staffId,
  staffName,
  open,
  onOpenChange,
  onSaved,
}: {
  staffId: string;
  staffName: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const { notifyAuthChanged } = useAuth();
  const [selected, setSelected] = useState<string[]>([]);
  // 记录已加载权限的 staffId，用于派生 loading，避免在 effect 内同步 setState
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loading = open && loadedFor !== staffId;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getStaffPermissions(staffId)
      .then((rows) => {
        if (cancelled) return;
        const row = rows.find((r) => r.userId === staffId);
        setSelected(row?.permissions ?? []);
      })
      .catch(() => {
        if (!cancelled) setSelected([]);
      })
      .finally(() => {
        if (!cancelled) setLoadedFor(staffId);
      });
    return () => {
      cancelled = true;
    };
  }, [open, staffId]);

  const toggle = (key: string) => {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const save = async () => {
    setSaving(true);
    const r = await setStaffPermissions({ userId: staffId, permissions: selected });
    setSaving(false);
    if (r.ok) {
      // 权限保存后刷新当前会话并广播给同客户端其他窗口，被授权人无需重新登录
      notifyAuthChanged();
      toast.success("权限已保存，即时生效");
      onSaved();
      onOpenChange(false);
    } else {
      toast.error(r.error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            权限设置 · {staffName}
          </DialogTitle>
          <DialogDescription>未勾选的权限将无法执行（老板不受限制）</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-2">
          {PERMISSION_DEFS.map((p) => {
            const checked = selected.includes(p.key);
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => toggle(p.key)}
                className={cn(
                  "flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                  checked ? "border-primary bg-primary-soft" : "border-input hover:bg-secondary"
                )}
              >
                <div>
                  <div className="flex items-center gap-1.5 text-body font-medium">
                    <span
                      className={cn(
                        "flex h-4 w-4 items-center justify-center rounded border text-[10px]",
                        checked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"
                      )}
                    >
                      {checked ? "✓" : ""}
                    </span>
                    {p.label}
                  </div>
                  <div className="ml-5.5 text-caption text-muted-foreground">{p.desc}</div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            <X className="h-4 w-4" />
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving || loading}>
            <Check className="h-4 w-4" />
            {saving ? "保存中…" : "保存"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}