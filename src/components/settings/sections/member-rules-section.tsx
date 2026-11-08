"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { updateMemberRules } from "@/app/(app)/settings/actions";
import type { UpdateMemberRulesInput } from "@/app/(app)/settings/actions";
import { SettingsDataGate, useSettingsData } from "@/components/settings/settings-data-provider";
import { useUnsavedGuard } from "@/components/settings/unsaved-guard";
import {
  SettingsField,
  SettingsFormCard,
  SettingsSection,
  focusInvalidField,
  type SettingsSaveOutcome,
} from "@/components/settings/settings-form";
import { SwitchField } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";

export function MemberRulesSection() {
  return (
    <SettingsDataGate>
      <MemberRulesForm />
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

/** 本页三张独立的设置卡，各自保存、各自校验，避免「改一处连带提交另一处」 */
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

function MemberRulesForm() {
  const { data, mutate } = useSettingsData();
  const [form, setForm] = useState<RulesFormState>(() => toFormState(data!.member));
  const [saved, setSaved] = useState<RulesFormState>(form);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pendingCard, setPendingCard] = useState<RulesCardKey | null>(null);
  const pendingRef = useRef<RulesCardKey | null>(null);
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
      if (pendingCard) return false;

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
      if (pendingRef.current) return false;
      pendingRef.current = card;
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
        pendingRef.current = null;
        setPendingCard(null);
      }
    },
    [form, mutate, pendingCard]
  );

  // 离开保护按顺序保存所有有改动的卡片；任一张失败就留在当前页
  const saveAll = useCallback(async (): Promise<boolean> => {
    if (dirty.validity && !(await saveCard("validity"))) return false;
    if (dirty.benefit && !(await saveCard("benefit"))) return false;
    if (dirty.refund && !(await saveCard("refund"))) return false;
    return true;
  }, [dirty, saveCard]);

  useUnsavedGuard({ isDirty: anyDirty, onSave: saveAll });

  return (
    <SettingsSection>
      <SettingsFormCard
        title="有效期与提醒"
        description="会员权益从充值成功当日起算；修改后需点下方「保存有效期设置」才生效。"
        dirty={dirty.validity}
        pending={pendingCard === "validity"}
        outcome={outcomes.validity}
        errorMessage={messages.validity}
        onSave={() => void saveCard("validity")}
        onReset={() => resetCard("validity")}
        saveLabel="保存有效期设置"
      >
        <div className="grid grid-cols-2 gap-4">
          <SettingsField
            id="member-valid-months"
            label="会员有效期（月）"
            hint="充值后按此月数计算权益到期日。"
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
              className="tabular"
            />
          </SettingsField>

          <SettingsField
            id="member-reminder-days"
            label="到期提醒提前天数"
            hint="到期前多少天开始提示续充。"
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
              className="tabular"
            />
          </SettingsField>
        </div>
      </SettingsFormCard>

      <SettingsFormCard
        title="权益判定"
        description="决定余额不足或有效期临近时，本单是否仍享会员价；以下开关修改后需保存才生效。"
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
            description="余额归零仅暂停会员价，不降级；充值后立即恢复。"
            checked={form.suspendOnZero}
            onCheckedChange={(next) => updateForm("benefit", { suspendOnZero: next })}
            disabled={pendingCard === "benefit"}
          />
          <SwitchField
            label="仅余额全额支付才享权益"
            description="开启后，余额不足以覆盖整单时，本单不享会员价。"
            checked={form.requireFullPay}
            onCheckedChange={(next) => updateForm("benefit", { requireFullPay: next })}
            disabled={pendingCard === "benefit"}
          />
          <SwitchField
            label="续费需满足等级门槛"
            description="开启后，有效期内充值本金不足当前等级门槛时，按本次金额重新评定等级。"
            checked={form.renewRequireThreshold}
            onCheckedChange={(next) => updateForm("benefit", { renewRequireThreshold: next })}
            disabled={pendingCard === "benefit"}
          />
        </div>
      </SettingsFormCard>

      <SettingsFormCard
        title="退卡规则"
        description="退卡时按此规则计算可退金额，修改后会用于之后发起的退卡；以下开关与费率需保存后生效。"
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
            description="赠送金不退还，从可退基数中全额扣除。"
            checked={form.refundPrincipalOnly}
            onCheckedChange={(next) => updateForm("refund", { refundPrincipalOnly: next })}
            disabled={pendingCard === "refund"}
          />
          <SwitchField
            label="扣回已享折扣"
            description="按会员累计已享折扣金额扣减，扣减不超过可退基数。"
            checked={form.refundDeductDiscount}
            onCheckedChange={(next) => updateForm("refund", { refundDeductDiscount: next })}
            disabled={pendingCard === "refund"}
          />
          <div className="pt-4">
            <SettingsField
              id="member-refund-fee"
              label="退卡手续费率（%）"
              hint="按可退基数计收，0 表示不收取，上限 20%。"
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
    </SettingsSection>
  );
}
