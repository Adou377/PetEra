"use client";

import { useCallback, useRef, useState } from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { updateMemberRules } from "@/app/(app)/settings/actions";
import {
  MemberLevelsEditor,
  draftsToLevelConfigs,
  focusLevelField,
  toLevelDrafts,
  validateLevelCommit,
  type LevelDraft,
  type LevelValidationError,
} from "@/components/settings/member-level-editor";
import { SettingsDataGate, useSettingsData } from "@/components/settings/settings-data-provider";
import { SettingsSection } from "@/components/settings/settings-form";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function MemberLevelsSection() {
  return (
    <SettingsDataGate>
      <MemberLevelsForm />
    </SettingsDataGate>
  );
}

type DeleteTarget = { key: string; label: string };

function MemberLevelsForm() {
  const { data, mutate } = useSettingsData();
  // 等级完全由配置驱动：不写死数量，也不引用具体等级枚举
  const [levels, setLevels] = useState<LevelDraft[]>(() => toLevelDrafts(data!.member.levels));
  // 基础等级以初始门槛最低的等级为准（key 稳定），排序后仍用它标记「基础」
  const [baseKey] = useState(() => {
    const pool = data!.member.levels;
    const lowest = pool.reduce(
      (acc, level) => (!acc || level.rechargeThreshold < acc.rechargeThreshold ? level : acc),
      pool[0]
    );
    return lowest?.key ?? "";
  });
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [outcome, setOutcome] = useState<"idle" | "saved" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [rowError, setRowError] = useState<LevelValidationError | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deletePending, setDeletePending] = useState(false);

  const handleChange = (next: LevelDraft[]) => setLevels(next);

  // 进入编辑时清掉上一次的保存结果；编辑中的失败提示保留到下次「完成」或「取消」
  const handleEditingChange = useCallback((next: boolean) => {
    setEditing(next);
    if (next) {
      setOutcome("idle");
      setErrorMessage(null);
      setRowError(null);
    }
  }, []);

  // 「完成」：先整表校验，通过后立即把整表落库（后端仍会做二次校验）
  const commitLevel = useCallback(
    async (key: string): Promise<boolean> => {
      if (pendingRef.current) return false;

      const validationError = validateLevelCommit(levels, key, baseKey);
      if (validationError) {
        setRowError(validationError);
        setOutcome("error");
        setErrorMessage(validationError.message);
        focusLevelField(validationError.key, validationError.field);
        return false;
      }

      const parsed = draftsToLevelConfigs(levels);
      if (!parsed.ok) {
        const fallback: LevelValidationError = { key, field: "key", message: parsed.error };
        setRowError(fallback);
        setOutcome("error");
        setErrorMessage(parsed.error);
        focusLevelField(fallback.key, fallback.field);
        return false;
      }

      pendingRef.current = true;
      setPending(true);
      try {
        const result = await updateMemberRules({ levels: parsed.levels });
        if (!result.ok) throw new Error(result.error);

        mutate((previous) => ({
          ...previous,
          member: { ...previous.member, levels: parsed.levels },
        }));
        // 用落库后的标准值刷新本地草稿（去空格、金额归一等），避免下次保存出现差异
        setLevels(toLevelDrafts(parsed.levels));
        setRowError(null);
        setOutcome("saved");
        setErrorMessage(null);
        return true;
      } catch (reason) {
        setOutcome("error");
        setErrorMessage(reason instanceof Error ? reason.message : "等级与折扣保存失败");
        return false;
      } finally {
        pendingRef.current = false;
        setPending(false);
      }
    },
    [levels, mutate, baseKey]
  );

  const requestDelete = useCallback(
    (level: LevelDraft) => {
      if (level.key === baseKey) return;
      setDeleteTarget({
        key: level.key,
        label: level.label.trim() || "未命名等级",
      });
    },
    [baseKey]
  );

  // 确认后才调用删除；后端按等级占用情况决定放行或返回占用人数
  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || deletePending) return;
    const remaining = levels.filter((level) => level.key !== deleteTarget.key);
    const parsed = draftsToLevelConfigs(remaining);
    if (!parsed.ok) {
      setDeleteTarget(null);
      setOutcome("error");
      setErrorMessage(parsed.error);
      return;
    }

    setDeletePending(true);
    try {
      const result = await updateMemberRules({ levels: parsed.levels });
      if (!result.ok) throw new Error(result.error);

      setLevels(remaining);
      mutate((previous) => ({
        ...previous,
        member: { ...previous.member, levels: parsed.levels },
      }));
      setRowError(null);
      setOutcome("saved");
      setErrorMessage(null);
    } catch (reason) {
      setOutcome("error");
      setErrorMessage(reason instanceof Error ? reason.message : "删除等级失败");
    } finally {
      setDeletePending(false);
      setDeleteTarget(null);
    }
  }, [deleteTarget, deletePending, levels, mutate]);

  const status = pending
    ? { tone: "pending" as const, text: "正在保存…" }
    : outcome === "error"
      ? { tone: "error" as const, text: `保存失败：${errorMessage ?? "请重试"}` }
      : outcome === "saved"
        ? { tone: "saved" as const, text: "已自动保存" }
        : editing
          ? { tone: "hint" as const, text: "编辑中，点行内「完成」即校验并保存" }
          : null;

  return (
    <SettingsSection>
      <div id="member-levels-editor">
        <MemberLevelsEditor
          levels={levels}
          baseKey={baseKey}
          onChange={handleChange}
          onCommit={commitLevel}
          onRequestDelete={requestDelete}
          onEditingChange={handleEditingChange}
          pending={pending || deletePending}
          rowError={rowError}
          footer={
            status ? (
              <div className="flex items-center gap-2" role="status" aria-live="polite">
                {status.tone === "pending" ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
                ) : status.tone === "saved" ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                ) : status.tone === "error" ? (
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
                ) : null}
                <span
                  className={
                    status.tone === "error"
                      ? "break-words text-caption text-destructive"
                      : status.tone === "saved"
                        ? "text-caption text-success"
                        : "text-caption text-muted-foreground"
                  }
                >
                  {status.text}
                </span>
              </div>
            ) : undefined
          }
        />
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletePending) setDeleteTarget(null);
        }}
        title={`删除等级「${deleteTarget?.label ?? ""}」？`}
        description="删除后，该等级的名称与三类折扣将从可选等级中移除。"
        tone="destructive"
        confirmLabel="删除等级"
        pending={deletePending}
        onConfirm={() => void confirmDelete()}
      >
        <ul className="space-y-1 text-muted-foreground">
          <li>· 若该等级仍有会员占用，后端会阻止删除并返回各等级占用人数；请先将要保留的会员迁移到其他等级。</li>
          <li>· 基础等级不可删除，只能修改名称与折扣。</li>
        </ul>
      </ConfirmDialog>
    </SettingsSection>
  );
}
