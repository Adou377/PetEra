"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { updateMemberRules } from "@/app/(app)/settings/actions";
import type { UpdateMemberRulesInput } from "@/app/(app)/settings/actions";
import {
  MemberLevelsEditor,
  draftsToLevelConfigs,
  focusLevelField,
  toLevelDrafts,
  validateLevelCommit,
  type LevelDraft,
  type LevelValidationError,
  type MemberLevelsEditorHandle,
} from "@/components/settings/member-level-editor";
import { SettingsDataGate, useSettingsData } from "@/components/settings/settings-data-provider";
import { useUnsavedGuard } from "@/components/settings/unsaved-guard";
import {
  SettingsField,
  SettingsFormCard,
  SettingsSection,
  focusInvalidField,
  type SettingsSaveOutcome,
} from "@/components/settings/settings-form";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SwitchField } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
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

/** 会员与等级：有效期/权益/退卡三张规则卡 + 等级与折扣表，统一未保存守卫 */
export function MemberRulesSection() {
  return (
    <SettingsDataGate>
      <MemberSettingsForm />
    </SettingsDataGate>
  );
}

type RulesFormState = {
  validMonths: string;
  reminderDays: string;
  feeRate: string;
  suspendOnZero: boolean;
  requireFullPay: boolean;
  renewRequireThreshold: boolean;
  refundPrincipalOnly: boolean;
  refundDeductDiscount: boolean;
};

/** 本页三张独立的规则卡，各自保存、各自校验，避免「改一处连带提交另一处」 */
type RulesCardKey = "validity" | "benefit" | "refund";

const RULES_CARD_FIELDS: Record<RulesCardKey, string[]> = {
  validity: ["member-valid-months", "member-reminder-days"],
  benefit: [],
  refund: ["member-refund-fee"],
};

function toFormState(rules: {
  memberValidMonths: number;
  memberExpiryReminderDays: number;
  refundFeeRate: number;
  suspendBenefitOnZeroBalance: boolean;
  requireFullBalancePay: boolean;
  renewRequireLevelThreshold: boolean;
  refundPrincipalOnly: boolean;
  refundDeductUsedDiscount: boolean;
}): RulesFormState {
  return {
    validMonths: String(rules.memberValidMonths),
    reminderDays: String(rules.memberExpiryReminderDays),
    feeRate: String(rules.refundFeeRate * 100),
    suspendOnZero: rules.suspendBenefitOnZeroBalance,
    requireFullPay: rules.requireFullBalancePay,
    renewRequireThreshold: rules.renewRequireLevelThreshold,
    refundPrincipalOnly: rules.refundPrincipalOnly,
    refundDeductDiscount: rules.refundDeductUsedDiscount,
  };
}

type DeleteTarget = { key: string; label: string };

function MemberSettingsForm() {
  const { data, mutate } = useSettingsData();
  const editorRef = useRef<MemberLevelsEditorHandle>(null);

  // ===== 规则卡状态 =====
  const [form, setForm] = useState<RulesFormState>(() => toFormState(data!.member));
  const [saved, setSaved] = useState<RulesFormState>(form);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pendingCard, setPendingCard] = useState<RulesCardKey | null>(null);
  const pendingCardRef = useRef<RulesCardKey | null>(null);
  const [outcomes, setOutcomes] = useState<Record<RulesCardKey, SettingsSaveOutcome>>({
    validity: "idle",
    benefit: "idle",
    refund: "idle",
  });
  const [messages, setMessages] = useState<Record<RulesCardKey, string | null>>({
    validity: null,
    benefit: null,
    refund: null,
  });

  const dirty = useMemo(
    () => ({
      validity: form.validMonths !== saved.validMonths || form.reminderDays !== saved.reminderDays,
      benefit:
        form.suspendOnZero !== saved.suspendOnZero ||
        form.requireFullPay !== saved.requireFullPay ||
        form.renewRequireThreshold !== saved.renewRequireThreshold,
      refund:
        form.feeRate !== saved.feeRate ||
        form.refundPrincipalOnly !== saved.refundPrincipalOnly ||
        form.refundDeductDiscount !== saved.refundDeductDiscount,
    }),
    [form, saved]
  );
  const anyDirty = dirty.validity || dirty.benefit || dirty.refund;

  // ===== 等级表状态 =====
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
  const [levelsPending, setLevelsPending] = useState(false);
  const levelsPendingRef = useRef(false);
  const [levelsOutcome, setLevelsOutcome] = useState<SettingsSaveOutcome>("idle");
  const [levelsErrorMessage, setLevelsErrorMessage] = useState<string | null>(null);
  const [rowError, setRowError] = useState<LevelValidationError | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  /** 保存后「等级顺序变化」摘要（金属族发生变化的等级） */
  const [visualSummary, setVisualSummary] = useState<string | null>(null);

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

  // ===== 规则卡更新与保存 =====
  const updateForm = (card: RulesCardKey, patch: Partial<RulesFormState>) => {
    setForm((previous) => ({ ...previous, ...patch }));
    setOutcomes((previous) => ({ ...previous, [card]: "idle" }));
    setMessages((previous) => ({ ...previous, [card]: null }));
    // 只清掉本卡字段的旧错误，其他卡已标红的内容继续保留
    setErrors((previous) => {
      if (Object.keys(previous).length === 0) return previous;
      const next = { ...previous };
      for (const field of RULES_CARD_FIELDS[card]) delete next[field];
      return next;
    });
  };

  const resetCard = (card: RulesCardKey) => {
    setForm((previous) => {
      if (card === "validity") {
        return {
          ...previous,
          validMonths: saved.validMonths,
          reminderDays: saved.reminderDays,
        };
      }
      if (card === "benefit") {
        return {
          ...previous,
          suspendOnZero: saved.suspendOnZero,
          requireFullPay: saved.requireFullPay,
          renewRequireThreshold: saved.renewRequireThreshold,
        };
      }
      return {
        ...previous,
        feeRate: saved.feeRate,
        refundPrincipalOnly: saved.refundPrincipalOnly,
        refundDeductDiscount: saved.refundDeductDiscount,
      };
    });
    setOutcomes((previous) => ({ ...previous, [card]: "idle" }));
    setMessages((previous) => ({ ...previous, [card]: null }));
    setErrors((previous) => {
      if (Object.keys(previous).length === 0) return previous;
      const next = { ...previous };
      for (const field of RULES_CARD_FIELDS[card]) delete next[field];
      return next;
    });
  };

  const saveCard = useCallback(
    async (card: RulesCardKey): Promise<boolean> => {
      if (pendingCardRef.current) return false;

      let payload: UpdateMemberRulesInput = {};
      let savedPatch: Partial<RulesFormState> = {};
      const nextErrors: Record<string, string> = {};

      if (card === "validity") {
        const validMonths = Number.parseInt(form.validMonths, 10);
        const reminderDays = Number.parseInt(form.reminderDays, 10);
        if (!Number.isInteger(validMonths) || validMonths < 1 || validMonths > 60) {
          nextErrors["member-valid-months"] = "会员有效期需在 1-60 个月之间";
        }
        if (!Number.isInteger(reminderDays) || reminderDays < 1 || reminderDays > 180) {
          nextErrors["member-reminder-days"] = "提前提醒天数需在 1-180 天之间";
        }
        payload = { memberValidMonths: validMonths, memberExpiryReminderDays: reminderDays };
        savedPatch = { validMonths: form.validMonths, reminderDays: form.reminderDays };
      } else if (card === "benefit") {
        payload = {
          suspendBenefitOnZeroBalance: form.suspendOnZero,
          requireFullBalancePay: form.requireFullPay,
          renewRequireLevelThreshold: form.renewRequireThreshold,
        };
        savedPatch = {
          suspendOnZero: form.suspendOnZero,
          requireFullPay: form.requireFullPay,
          renewRequireThreshold: form.renewRequireThreshold,
        };
      } else {
        const feeRate = Number.parseFloat(form.feeRate || "0");
        if (!Number.isFinite(feeRate) || feeRate < 0 || feeRate > 20) {
          nextErrors["member-refund-fee"] = "退卡手续费率需在 0-20% 之间";
        }
        payload = {
          refundFeeRate: feeRate / 100,
          refundPrincipalOnly: form.refundPrincipalOnly,
          refundDeductUsedDiscount: form.refundDeductDiscount,
        };
        savedPatch = {
          feeRate: form.feeRate,
          refundPrincipalOnly: form.refundPrincipalOnly,
          refundDeductDiscount: form.refundDeductDiscount,
        };
      }

      if (Object.keys(nextErrors).length > 0) {
        setErrors((previous) => ({ ...previous, ...nextErrors }));
        focusInvalidField(Object.keys(nextErrors)[0]);
        setOutcomes((previous) => ({ ...previous, [card]: "error" }));
        setMessages((previous) => ({
          ...previous,
          [card]: "有字段未通过校验，请检查标红项",
        }));
        return false;
      }

      // 校验通过时先清掉本卡旧错误，避免错误提示与新内容同时存在
      setErrors((previous) => {
        if (Object.keys(previous).length === 0) return previous;
        const next = { ...previous };
        for (const field of RULES_CARD_FIELDS[card]) delete next[field];
        return next;
      });
      pendingCardRef.current = card;
      setPendingCard(card);
      try {
        const result = await updateMemberRules(payload);
        if (!result.ok) throw new Error(result.error);

        setSaved((previous) => ({ ...previous, ...savedPatch }));
        mutate((previous) => ({ ...previous, member: { ...previous.member, ...payload } }));
        setOutcomes((previous) => ({ ...previous, [card]: "saved" }));
        setMessages((previous) => ({ ...previous, [card]: null }));
        return true;
      } catch (reason) {
        setOutcomes((previous) => ({ ...previous, [card]: "error" }));
        setMessages((previous) => ({
          ...previous,
          [card]: reason instanceof Error ? reason.message : "会员规则保存失败",
        }));
        return false;
      } finally {
        pendingCardRef.current = null;
        setPendingCard(null);
      }
    },
    [form, mutate]
  );

  // ===== 等级表更新与保存 =====
  const handleChange = (next: LevelDraft[]) => setLevels(next);

  // 进入编辑时清掉上一次的保存结果；编辑中的失败提示保留到下次「完成」或「取消」
  const handleEditingChange = useCallback((next: boolean) => {
    setEditing(next);
    if (next) {
      setLevelsOutcome("idle");
      setLevelsErrorMessage(null);
      setRowError(null);
    }
  }, []);

  // 「完成」：先整表校验，通过后立即把整表落库（后端仍会做二次校验）
  const commitLevel = useCallback(
    async (key: string): Promise<boolean> => {
      if (levelsPendingRef.current) return false;

      const validationError = validateLevelCommit(levels, key, baseKey);
      if (validationError) {
        setRowError(validationError);
        setLevelsOutcome("error");
        setLevelsErrorMessage(validationError.message);
        focusLevelField(validationError.key, validationError.field);
        return false;
      }

      const parsed = draftsToLevelConfigs(levels);
      if (!parsed.ok) {
        const fallback: LevelValidationError = { key, field: "key", message: parsed.error };
        setRowError(fallback);
        setLevelsOutcome("error");
        setLevelsErrorMessage(parsed.error);
        focusLevelField(fallback.key, fallback.field);
        return false;
      }

      levelsPendingRef.current = true;
      setLevelsPending(true);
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
        setLevelsOutcome("saved");
        setLevelsErrorMessage(null);
        publishVisualSummary(beforeVisuals, toLevelDrafts(parsed.levels));
        broadcastLevelsChanged();
        return true;
      } catch (reason) {
        setLevelsOutcome("error");
        setLevelsErrorMessage(reason instanceof Error ? reason.message : "等级与折扣保存失败");
        return false;
      } finally {
        levelsPendingRef.current = false;
        setLevelsPending(false);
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
      setLevelsOutcome("error");
      setLevelsErrorMessage(parsed.error);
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
      setLevelsOutcome("saved");
      setLevelsErrorMessage(null);
      publishVisualSummary(beforeVisuals, remaining);
      broadcastLevelsChanged();
    } catch (reason) {
      setLevelsOutcome("error");
      setLevelsErrorMessage(reason instanceof Error ? reason.message : "删除等级失败");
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

  /** 统一离开守卫：按顺序保存所有有改动的规则卡，再完成等级行编辑；任一失败留在当前页 */
  const saveAll = useCallback(async (): Promise<boolean> => {
    if (dirty.validity && !(await saveCard("validity"))) return false;
    if (dirty.benefit && !(await saveCard("benefit"))) return false;
    if (dirty.refund && !(await saveCard("refund"))) return false;
    if (editing && !(await editorRef.current?.finishEdit())) return false;
    return true;
  }, [dirty, saveCard, editing]);

  useUnsavedGuard({ isDirty: anyDirty || editing, onSave: saveAll });

  const levelStatus = levelsPending || deletePending
    ? { tone: "pending" as const, text: "正在保存…" }
    : levelsOutcome === "error"
      ? { tone: "error" as const, text: `保存失败：${levelsErrorMessage ?? "请重试"}` }
      : levelsOutcome === "saved"
        ? { tone: "saved" as const, text: "已自动保存" }
        : editing
          ? { tone: "hint" as const, text: "编辑中，点行内「完成」即校验并保存" }
          : null;

  return (
    <SettingsSection>
      <div id="member-levels-editor">
        <MemberLevelsEditor
          ref={editorRef}
          title="等级与折扣"
          description="门槛需唯一，保存后按门槛从低到高重排"
          levels={levels}
          baseKey={baseKey}
          onChange={handleChange}
          onCommit={commitLevel}
          onRequestDelete={requestDelete}
          onEditingChange={handleEditingChange}
          pending={levelsPending || deletePending}
          rowError={rowError}
          footer={
            levelStatus || visualSummary ? (
              <div className="space-y-1">
                {levelStatus ? (
                  <div className="flex items-center gap-2" role="status" aria-live="polite">
                    {levelStatus.tone === "pending" ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
                    ) : levelStatus.tone === "saved" ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                    ) : levelStatus.tone === "error" ? (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
                    ) : null}
                    <span
                      className={
                        levelStatus.tone === "error"
                          ? "break-words text-caption text-destructive"
                          : levelStatus.tone === "saved"
                            ? "text-caption text-success"
                            : "text-caption text-muted-foreground"
                      }
                    >
                      {levelStatus.text}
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

      <div className="grid gap-5 xl:grid-cols-2">
        <SettingsFormCard
          title="有效期与提醒"
          description="充值成功当日起算"
          dirty={dirty.validity}
          pending={pendingCard === "validity"}
          outcome={outcomes.validity}
          errorMessage={messages.validity}
          onSave={() => void saveCard("validity")}
          onReset={() => resetCard("validity")}
          saveLabel="保存有效期设置"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SettingsField
              id="member-valid-months"
              label="会员有效期（月）"
              error={errors["member-valid-months"]}
            >
              <Input
                id="member-valid-months"
                type="number"
                inputMode="numeric"
                min={1}
                max={60}
                value={form.validMonths}
                aria-invalid={Boolean(errors["member-valid-months"])}
                disabled={pendingCard === "validity"}
                onChange={(event) => updateForm("validity", { validMonths: event.target.value })}
                className="tabular max-w-40"
              />
            </SettingsField>

            <SettingsField
              id="member-reminder-days"
              label="到期提醒提前天数"
              error={errors["member-reminder-days"]}
            >
              <Input
                id="member-reminder-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={180}
                value={form.reminderDays}
                aria-invalid={Boolean(errors["member-reminder-days"])}
                disabled={pendingCard === "validity"}
                onChange={(event) => updateForm("validity", { reminderDays: event.target.value })}
                className="tabular max-w-40"
              />
            </SettingsField>
          </div>
        </SettingsFormCard>

        <SettingsFormCard
          title="权益判定"
          dirty={dirty.benefit}
          pending={pendingCard === "benefit"}
          outcome={outcomes.benefit}
          errorMessage={messages.benefit}
          onSave={() => void saveCard("benefit")}
          onReset={() => resetCard("benefit")}
          saveLabel="保存权益判定"
        >
          <div className="divide-y divide-border/50">
            <SwitchField
              label="余额为 0 时暂停权益"
              description="仅暂停会员价，不降级"
              checked={form.suspendOnZero}
              onCheckedChange={(next) => updateForm("benefit", { suspendOnZero: next })}
              disabled={pendingCard === "benefit"}
            />
            <SwitchField
              label="仅余额全额支付才享权益"
              checked={form.requireFullPay}
              onCheckedChange={(next) => updateForm("benefit", { requireFullPay: next })}
              disabled={pendingCard === "benefit"}
            />
            <SwitchField
              label="续费需满足等级门槛"
              description="按本次充值本金重新评定等级"
              checked={form.renewRequireThreshold}
              onCheckedChange={(next) => updateForm("benefit", { renewRequireThreshold: next })}
              disabled={pendingCard === "benefit"}
            />
          </div>
        </SettingsFormCard>
      </div>

      <SettingsFormCard
        title="退卡规则"
        tone="danger"
        dirty={dirty.refund}
        pending={pendingCard === "refund"}
        outcome={outcomes.refund}
        errorMessage={messages.refund}
        onSave={() => void saveCard("refund")}
        onReset={() => resetCard("refund")}
        saveLabel="保存退卡规则"
      >
        <div className="divide-y divide-border/50">
          <SwitchField
            label="仅退本金"
            description="赠送金不退还"
            checked={form.refundPrincipalOnly}
            onCheckedChange={(next) => updateForm("refund", { refundPrincipalOnly: next })}
            disabled={pendingCard === "refund"}
          />
          <SwitchField
            label="扣回已享折扣"
            description="按累计已享折扣扣减"
            checked={form.refundDeductDiscount}
            onCheckedChange={(next) => updateForm("refund", { refundDeductDiscount: next })}
            disabled={pendingCard === "refund"}
          />
          <div className="pt-4">
            <SettingsField
              id="member-refund-fee"
              label="退卡手续费率（%）"
              hint="0 表示不收取，上限 20%"
              error={errors["member-refund-fee"]}
            >
              <Input
                id="member-refund-fee"
                type="number"
                inputMode="decimal"
                min={0}
                max={20}
                value={form.feeRate}
                aria-invalid={Boolean(errors["member-refund-fee"])}
                disabled={pendingCard === "refund"}
                onChange={(event) => updateForm("refund", { feeRate: event.target.value })}
                className="tabular max-w-40"
              />
            </SettingsField>
          </div>
        </div>
      </SettingsFormCard>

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
