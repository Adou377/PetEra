"use client";

import { useState } from "react";
import { Check, Plus, PawPrint, ShieldCheck, AlertTriangle, Pencil, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "sonner";
import { useMemberDetailStore } from "@/stores/member-detail";
import type { MemberDetail, PetDetail, VaccineDetail, DewormDetail } from "./member-detail-sheet";
import {
  addVaccine,
  updateVaccine,
  deleteVaccine,
  addDeworm,
  updateDeworm,
  deleteDeworm,
} from "@/app/(app)/members/actions";
import { PetForm } from "./pet-form";
import { EmptyState } from "@/components/ui/empty-state";

// 刷新当前会员详情（成员详情抽屉监听 member-changed 事件重新拉取）
function refreshMember(memberId: string | null | undefined) {
  if (!memberId) return;
  window.dispatchEvent(new CustomEvent("member-changed", { detail: { memberId } }));
}

type RecordFormState = {
  id?: string;
  name: string;
  date: string;
  nextDueDate: string;
  vetName: string;
  notes: string;
};

function emptyForm(): RecordFormState {
  return { name: "", date: "", nextDueDate: "", vetName: "", notes: "" };
}

// 疫苗/驱虫统一录入表单（新增时 kind 决定保存的信道；编辑时预填）
function RecordForm({
  kind,
  petId,
  memberId,
  initial,
  onDone,
  onCancel,
}: {
  kind: "vaccine" | "deworm";
  petId: string;
  memberId?: string | null;
  initial?: RecordFormState | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<RecordFormState>(initial ?? emptyForm());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (k: keyof RecordFormState, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError(kind === "vaccine" ? "疫苗名称必填" : "驱虫药名必填");
      return;
    }
    if (!form.date) {
      setError(kind === "vaccine" ? "接种日期必填" : "驱虫日期必填");
      return;
    }
    setSaving(true);
    setError(null);
    const result = initial?.id
      ? kind === "vaccine"
        ? await updateVaccine({
            petId,
            id: initial.id,
            name: form.name.trim(),
            vaccineDate: form.date,
            nextDueDate: form.nextDueDate || null,
            vetName: form.vetName.trim() || null,
            notes: form.notes.trim() || null,
          })
        : await updateDeworm({
            petId,
            id: initial.id,
            name: form.name.trim(),
            dewormDate: form.date,
            nextDueDate: form.nextDueDate || null,
            vetName: form.vetName.trim() || null,
            notes: form.notes.trim() || null,
          })
      : kind === "vaccine"
        ? await addVaccine({
            petId,
            name: form.name.trim(),
            vaccineDate: form.date,
            nextDueDate: form.nextDueDate || null,
            vetName: form.vetName.trim() || null,
            notes: form.notes.trim() || null,
          })
        : await addDeworm({
            petId,
            name: form.name.trim(),
            dewormDate: form.date,
            nextDueDate: form.nextDueDate || null,
            vetName: form.vetName.trim() || null,
            notes: form.notes.trim() || null,
          });
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    refreshMember(memberId);
    onDone();
  };

  return (
    <form onSubmit={submit} className="mt-3 rounded-lg border border-border/60 bg-muted/30 p-3 space-y-2.5">
      <div className="grid grid-cols-2 gap-2.5">
        <div className="col-span-2">
          <Label className="text-caption">{kind === "vaccine" ? "疫苗名称" : "驱虫药名"} *</Label>
          <Input
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder={kind === "vaccine" ? "如 狂犬疫苗" : "如 大宠爱"}
            className="mt-1 h-8"
          />
        </div>
        <div>
          <Label className="text-caption">{kind === "vaccine" ? "接种日期" : "驱虫日期"} *</Label>
          <DatePicker
            value={form.date}
            onChange={(v) => set("date", v)}
            className="mt-1"
            aria-label={kind === "vaccine" ? "接种日期" : "驱虫日期"}
          />
        </div>
        <div>
          <Label className="text-caption">下次日期</Label>
          <DatePicker
            value={form.nextDueDate}
            onChange={(v) => set("nextDueDate", v)}
            className="mt-1"
            aria-label="下次日期"
          />
        </div>
        <div>
          <Label className="text-caption">兽医</Label>
          <Input
            value={form.vetName}
            onChange={(e) => set("vetName", e.target.value)}
            className="mt-1 h-8"
          />
        </div>
        <div className="col-span-2">
          <Label className="text-caption">备注</Label>
          <Textarea
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
            className="mt-1"
          />
        </div>
      </div>
      {error && <p className="text-caption text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="md" onClick={onCancel}>
          <X className="h-4 w-4" />
          取消
        </Button>
        <Button type="submit" size="md" disabled={saving}>
          <Check className="h-4 w-4" />
          {saving ? "保存中…" : initial?.id ? "保存修改" : "添加"}
        </Button>
      </div>
    </form>
  );
}

// 健康时间线条目（疫苗/驱虫通用），支持编辑/删除
function HealthTimeline({
  records,
  onEdit,
  onDelete,
}: {
  records: { id: string; name: string; date: string; nextDueDate: string | null; vetName: string | null; notes: string | null }[];
  onEdit: (r: RecordFormState) => void;
  onDelete: (r: (typeof records)[number]) => void;
}) {
  if (records.length === 0) {
    return (
      <EmptyState
        compact
        title="还没有健康记录"
        hint="点击右上方「添加」录入第一条"
      />
    );
  }
  return (
    <div className="space-y-3">
      {records.map((r, i) => (
        <div key={r.id} className="relative flex gap-3 pl-4">
          {i < records.length - 1 && (
            <span className="absolute left-[3px] top-4 h-full w-px bg-border" />
          )}
          <span className="absolute left-0 top-1.5 h-[7px] w-[7px] rounded-full bg-info" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-body font-medium">{r.name}</span>
              <span className="text-caption text-muted-foreground">
                {new Date(r.date).toLocaleDateString("zh-CN")}
              </span>
            </div>
            {(r.nextDueDate || r.vetName) && (
              <div className="text-caption text-muted-foreground">
                {r.nextDueDate ? `下次：${new Date(r.nextDueDate).toLocaleDateString("zh-CN")}` : ""}
                {r.vetName ? ` · ${r.vetName}` : ""}
              </div>
            )}
            {r.notes && <div className="text-caption text-muted-foreground">备注：{r.notes}</div>}
          </div>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" iconOnly
              type="button"
              title="编辑"
              aria-label="编辑档案"
              onClick={() =>
                onEdit({
                  id: r.id,
                  name: r.name,
                  date: r.date.slice(0, 10),
                  nextDueDate: r.nextDueDate ? r.nextDueDate.slice(0, 10) : "",
                  vetName: r.vetName ?? "",
                  notes: r.notes ?? "",
                })
              }
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button variant="outline" size="sm" iconOnly
              danger
              type="button"
              title="删除"
              aria-label="删除档案"
              onClick={() => onDelete(r)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

function HealthSection({
  kind,
  pet,
  memberId,
}: {
  kind: "vaccine" | "deworm";
  pet: PetDetail;
  memberId?: string | null;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<RecordFormState | null>(null);
  // 删除记录的二次确认目标
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  const isVaccine = kind === "vaccine";
  const records = (isVaccine ? pet.vaccines : pet.dewormRecords) as (
    | VaccineDetail
    | DewormDetail
  )[];
  const normalized = records.map((r) => ({
    id: r.id,
    name: r.name,
    date: (isVaccine ? (r as VaccineDetail).vaccineDate : (r as DewormDetail).dewormDate) as string,
    nextDueDate: r.nextDueDate,
    vetName: r.vetName,
    notes: r.notes,
  }));

  const handleDelete = async (r: { id: string; name: string }) => {
    const result = isVaccine
      ? await deleteVaccine({ petId: pet.id, id: r.id })
      : await deleteDeworm({ petId: pet.id, id: r.id });
    if (result.error) {
      toast.error(result.error);
      return;
    }
    refreshMember(memberId);
  };

  // 删除记录：二次确认通过后执行
  const confirmDelete = async () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteTarget(null);
    await handleDelete(target);
  };

  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-label text-muted-foreground">
          {isVaccine ? "疫苗记录" : "驱虫记录"}
        </span>
        <Button variant="link" size="sm"
          type="button"
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-caption text-primary-ink hover:bg-primary/10 h-auto"
          onClick={() => {
            setEditing(null);
            setShowForm((v) => !v);
          }}
        >
          {showForm && !editing ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
          {showForm && !editing ? "取消" : "添加"}
        </Button>
      </div>

      {showForm && !editing ? (
        <RecordForm
          kind={kind}
          petId={pet.id}
          memberId={memberId}
          onDone={() => setShowForm(false)}
          onCancel={() => setShowForm(false)}
        />
      ) : null}

      {editing ? (
        <RecordForm
          kind={kind}
          petId={pet.id}
          memberId={memberId}
          initial={editing}
          onDone={() => setEditing(null)}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <HealthTimeline
          records={normalized}
          onEdit={(r) => {
            setShowForm(false);
            setEditing(r);
          }}
          onDelete={(r) => setDeleteTarget({ id: r.id, name: r.name })}
        />
      )}

      {/* 删除疫苗 / 驱虫记录 */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`删除「${deleteTarget?.name ?? ""}」记录？`}
        description={`删除后不可恢复，下次${isVaccine ? "疫苗" : "驱虫"}提醒会一并取消。`}
        confirmLabel="删除记录"
        tone="destructive"
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

export function PetPanel({ member }: { member: MemberDetail }) {
  const [showForm, setShowForm] = useState(false);
  const selectedMemberId = useMemberDetailStore((s) => s.selectedMemberId);

  return (
    <div className="space-y-4">
      {/* 已有宠物时表单入口常驻（空态时由下方虚线卡片承担），支持连续添加多只 */}
      {member.pets.length > 0 && !showForm && (
        <div className="flex justify-end">
          <Button variant="outline" size="md" onClick={() => setShowForm(true)}>
            <Plus className="h-4 w-4" />
            添加宠物
          </Button>
        </div>
      )}

      {member.pets.length === 0 && !showForm && (
        <div className="rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center">
          <div className="mb-2 text-3xl">🐶</div>
          <p className="text-body text-muted-foreground">还没有绑定宠物</p>
          <Button
            className="mt-3"
            size="md"
            onClick={() => setShowForm(true)}
          >
            <Plus className="h-4 w-4" />
            添加宠物
          </Button>
        </div>
      )}

      {member.pets.map((pet) => (
        <div
          key={pet.id}
          className="rounded-xl border border-border/60 bg-card p-4"
        >
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft">
                <PawPrint className="h-5 w-5 text-primary-ink" />
              </div>
              <div>
                <div className="text-body font-medium">{pet.name}</div>
                <div className="text-caption text-muted-foreground">
                  {pet.breed ?? "未知品种"}
                  {pet.weight ? ` · ${pet.weight}kg` : ""}
                </div>
              </div>
            </div>
            <div className="flex gap-1.5">
              {pet.isNeutered && (
                <Badge
                  variant="secondary"
                  className="rounded-md bg-success/10 text-success"
                >
                  <ShieldCheck className="mr-1 h-3 w-3" />
                  已绝育
                </Badge>
              )}
              {pet.allergies && (
                <Badge
                  variant="secondary"
                  className="rounded-md bg-warning/10 text-warning"
                >
                  <AlertTriangle className="mr-1 h-3 w-3" />
                  过敏
                </Badge>
              )}
            </div>
          </div>

          {pet.allergies && (
            <div className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-caption text-warning">
              过敏史：{pet.allergies}
            </div>
          )}

          {pet.notes && (
            <div className="mt-2 text-caption text-muted-foreground">
              备注：{pet.notes}
            </div>
          )}

          <HealthSection kind="vaccine" pet={pet} memberId={selectedMemberId} />
          <HealthSection kind="deworm" pet={pet} memberId={selectedMemberId} />
        </div>
      ))}

      {showForm && (
        <PetForm
          memberId={selectedMemberId ?? ""}
          onDone={() => setShowForm(false)}
        />
      )}
    </div>
  );
}