"use client";

import { useCallback, useMemo, useRef, useState } from "react";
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
import {
  describeLevelVisualChanges,
  resolveLevelVisuals,
  type LevelVisualMeta,
} from "@/lib/member-level-visual";

/** 等级配置变更事件：会员列表与已打开的详情抽屉都监听它刷新 */
export const MEMBER_LEVELS_CHANGED_EVENT = "member-levels-changed";

/** 草稿 → 按充值门槛升序的视觉派生输入 */
function toVisualLevels(drafts: LevelDraft[]): { key: string; label: string }[] {
  return drafts
    .map((draft) => ({
      key: draft.key,
      label: draft.label.trim() || draft.key,
      cents: Math.round(Number(draft.rechargeYuan) * 100),
    }))
    .sort((a, b) => a.cents - b.cents)
    .map(({ key, label }) => ({ key, label }));
}

function labelMap(levels: { key: string; label: string }[]): Map<string, string> {
  return new Map(levels.map((level) => [level.key, level.label]));
}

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
  /** 保存后「等级顺序变化」摘要（金属族发生变化的等级） */
  const [visualSummary, setVisualSummary] = useState<string | null>(null);

  const handleChange = (next: LevelDraft[]) => setLevels(next);

  // 保存前后的视觉派生（用于「颜色/顺序变化」摘要）
  const beforeVisuals = useMemo(
    () => resolveLevelVisuals(toVisualLevels(levels)),
    [levels]
  );

  /** 落库成功后广播：会员列表与已打开的详情抽屉据此刷新等级名与等级视觉 */
  const broadcastLevelsChanged = useCallback(() => {
    window.dispatchEvent(new CustomEvent(MEMBER_LEVELS_CHANGED_EVENT));
  }, []);

  /** 计算并展示金属族变化摘要（无变化则清空） */
  const publishVisualSummary = useCallback(
    (before: Map<string, LevelVisualMeta>, afterLevels: LevelDraft[]) => {
      const afterLevelsSorted = toVisualLevels(afterLevels);
      const after = resolveLevelVisuals(afterLevelsSorted);
      const changes = describeLevelVisualChanges(
        before,
        after,
        labelMap(afterLevelsSorted)
      );
      setVisualSummary(
        changes.length > 0 ? `等级顺序变化：${changes.join("；")}` : null
      );
    },
    []
  );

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
        publishVisualSummary(beforeVisuals, toLevelDrafts(parsed.levels));
        broadcastLevelsChanged();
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
    [levels, mutate, baseKey, beforeVisuals, publishVisualSummary, broadcastLevelsChanged]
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
      publishVisualSummary(beforeVisuals, remaining);
      broadcastLevelsChanged();
    } catch (reason) {
      setOutcome("error");
      setErrorMessage(reason instanceof Error ? reason.message : "删除等级失败");
    } finally {
      setDeletePending(false);
      setDeleteTarget(null);
    }
  }, [
    deleteTarget,
    deletePending,
    levels,
    mutate,
    beforeVisuals,
    publishVisualSummary,
    broadcastLevelsChanged,
  ]);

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
            status || visualSummary ? (
              <div className="space-y-1">
                {status ? (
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
                ) : null}
                {visualSummary ? (
                  <p className="break-words text-caption text-muted-foreground">
                    {visualSummary}
                  </p>
                ) : null}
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
