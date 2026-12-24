"use client";

import { useCallback, useState } from "react";
import { updateBillingRules, updatePrefs } from "@/app/(app)/settings/actions";
import { SettingsDataGate, useSettingsData } from "@/components/settings/settings-data-provider";
import { useUnsavedGuard } from "@/components/settings/unsaved-guard";
import {
  SettingsCard,
  SettingsField,
  SettingsFormCard,
  SettingsSection,
  focusInvalidField,
  type SettingsSaveOutcome,
} from "@/components/settings/settings-form";
import { SwitchField } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";

export function CashierSection() {
  return (
    <SettingsDataGate>
      <CashierForm />
    </SettingsDataGate>
  );
}

type SwitchKey = "reminder";
type SwitchStatus = { tone: "pending" | "saved" | "error"; text: string };

const RATE_FIELDS = [
  { key: "small", id: "cashier-small-rate", label: "小笼预设日价（元）", hint: "新增小笼时自动预填，可单笼修改；留空表示未设置。" },
  { key: "medium", id: "cashier-medium-rate", label: "中笼预设日价（元）", hint: "新增中笼时自动预填，可单笼修改；留空表示未设置。" },
  { key: "large", id: "cashier-large-rate", label: "大笼预设日价（元）", hint: "新增大笼时自动预填，可单笼修改；留空表示未设置。" },
] as const;

type RateKey = (typeof RATE_FIELDS)[number]["key"];
type BillingFields = Record<"deposit" | RateKey, string>;

const EMPTY_ERRORS: Partial<Record<keyof BillingFields, string>> = {};

function CashierForm() {
  const { data, mutate } = useSettingsData();
  const [reminderEnabled, setReminderEnabled] = useState(data!.prefs.reminderEnabled);
  const [pendingKey, setPendingKey] = useState<SwitchKey | null>(null);
  const [switchStatus, setSwitchStatus] = useState<Partial<Record<SwitchKey, SwitchStatus>>>({});

  const toRateInput = (value: number) => (value === 0 ? "" : String(Number(value.toFixed(2))));
  const initialFields: BillingFields = {
    deposit: String(Number(data!.billing.boardingDefaultDeposit.toFixed(2))),
    small: toRateInput(data!.billing.boardingSmallDailyRate),
    medium: toRateInput(data!.billing.boardingMediumDailyRate),
    large: toRateInput(data!.billing.boardingLargeDailyRate),
  };
  const [fields, setFields] = useState<BillingFields>(initialFields);
  const [savedFields, setSavedFields] = useState<BillingFields>(initialFields);
  const [errors, setErrors] = useState<Partial<Record<keyof BillingFields, string>>>(EMPTY_ERRORS);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<SettingsSaveOutcome>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dirty = (Object.keys(fields) as (keyof BillingFields)[]).some(
    (key) => fields[key] !== savedFields[key]
  );

  const updateField = (key: keyof BillingFields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
    setOutcome("idle");
    setErrorMessage(null);
  };

  const toggle = async (key: SwitchKey, next: boolean) => {
    if (pendingKey) return;
    const previous = reminderEnabled;

    // 乐观更新：先给反馈，失败再回滚，成功不弹 toast
    setReminderEnabled(next);
    setPendingKey(key);
    setSwitchStatus((status) => ({ ...status, [key]: { tone: "pending", text: "保存中…" } }));

    try {
      const result = await updatePrefs({ reminderEnabled: next });
      if (!result.ok) throw new Error(result.error);

      mutate((previousData) => ({
        ...previousData,
        prefs: { ...previousData.prefs, reminderEnabled: next },
      }));
      setSwitchStatus((status) => ({ ...status, [key]: { tone: "saved", text: "已保存" } }));
    } catch (reason) {
      setReminderEnabled(previous);
      setSwitchStatus((status) => ({
        ...status,
        [key]: {
          tone: "error",
          text: reason instanceof Error ? reason.message : "保存失败，已恢复原状态",
        },
      }));
    } finally {
      setPendingKey(null);
    }
  };

  const saveBilling = useCallback(async (): Promise<boolean> => {
    const nextErrors: Partial<Record<keyof BillingFields, string>> = {};
    const normalized = {} as Record<keyof BillingFields, number>;
    const labels: Record<keyof BillingFields, { id: string; label: string; allowEmpty: boolean }> = {
      deposit: { id: "cashier-deposit", label: "寄养默认押金", allowEmpty: false },
      small: { id: "cashier-small-rate", label: "小笼预设日价", allowEmpty: true },
      medium: { id: "cashier-medium-rate", label: "中笼预设日价", allowEmpty: true },
      large: { id: "cashier-large-rate", label: "大笼预设日价", allowEmpty: true },
    };

    for (const key of Object.keys(labels) as (keyof BillingFields)[]) {
      const raw = fields[key].trim();
      const meta = labels[key];
      if (raw === "" && meta.allowEmpty) {
        normalized[key] = 0;
        continue;
      }
      if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
        nextErrors[key] = `${meta.label}需为不小于 0 的数字，最多两位小数`;
        continue;
      }
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0) {
        nextErrors[key] = `${meta.label}需为不小于 0 的数字`;
      } else if (value > 100000) {
        nextErrors[key] = `${meta.label}不能超过 100000 元`;
      } else {
        normalized[key] = Math.round(value * 100) / 100;
      }
    }

    const firstErrorKey = (Object.keys(labels) as (keyof BillingFields)[]).find(
      (key) => nextErrors[key]
    );
    setErrors(nextErrors);
    if (firstErrorKey) {
      focusInvalidField(labels[firstErrorKey].id);
      setOutcome("error");
      setErrorMessage(nextErrors[firstErrorKey] ?? null);
      return false;
    }

    setPending(true);
    try {
      const result = await updateBillingRules({
        boardingDefaultDeposit: normalized.deposit,
        boardingSmallDailyRate: normalized.small,
        boardingMediumDailyRate: normalized.medium,
        boardingLargeDailyRate: normalized.large,
      });
      if (!result.ok) throw new Error(result.error);

      const nextFields: BillingFields = {
        deposit: String(normalized.deposit),
        small: toRateInput(normalized.small),
        medium: toRateInput(normalized.medium),
        large: toRateInput(normalized.large),
      };
      setFields(nextFields);
      setSavedFields(nextFields);
      mutate((previous) => ({
        ...previous,
        billing: {
          ...previous.billing,
          boardingDefaultDeposit: normalized.deposit,
          boardingSmallDailyRate: normalized.small,
          boardingMediumDailyRate: normalized.medium,
          boardingLargeDailyRate: normalized.large,
        },
      }));
      setOutcome("saved");
      setErrorMessage(null);
      return true;
    } catch (reason) {
      setOutcome("error");
      setErrorMessage(reason instanceof Error ? reason.message : "寄养计费参数保存失败");
      return false;
    } finally {
      setPending(false);
    }
  }, [fields, mutate]);

  useUnsavedGuard({ isDirty: dirty, onSave: saveBilling });

  return (
    <SettingsSection>
      <SettingsCard
        title="收银台偏好"
        description="以下开关切换后立即生效并自动保存，不需要再点保存。"
      >
        <div className="divide-y divide-border/50">
          <SwitchField
            label="智能提醒"
            description="启动时自动扫描会员生日、疫苗到期、寄养到期、寄养待结算超 1 天与会员权益到期。关闭后不再生成新提醒，已有提醒保留。"
            checked={reminderEnabled}
            onCheckedChange={(next) => toggle("reminder", next)}
            disabled={pendingKey === "reminder"}
            status={switchStatus.reminder}
          />
        </div>
      </SettingsCard>

      <SettingsFormCard
        title="寄养默认计费参数"
        description="新建寄养单时自动带出的押金，以及新增笼位时按规格预填的日价。修改预设价只影响后续新增笼位，不会改动已有笼位价格与在住订单；调整单个笼位请在笼位管理中编辑。"
        dirty={dirty}
        pending={pending}
        outcome={outcome}
        errorMessage={errorMessage}
        onSave={saveBilling}
        onReset={() => {
          setFields(savedFields);
          setErrors(EMPTY_ERRORS);
          setOutcome("idle");
          setErrorMessage(null);
        }}
        saveLabel="保存计费参数"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SettingsField
            id="cashier-deposit"
            label="默认押金（元）"
            hint="新建寄养单时自动带出，可手动调整；填 0 表示默认不收取押金。"
            error={errors.deposit}
          >
            <Input
              id="cashier-deposit"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={fields.deposit}
              aria-invalid={Boolean(errors.deposit)}
              onChange={(event) => updateField("deposit", event.target.value)}
              className="tabular max-w-48"
            />
          </SettingsField>

          {RATE_FIELDS.map((field) => (
            <SettingsField
              key={field.key}
              id={field.id}
              label={field.label}
              hint={field.hint}
              error={errors[field.key]}
            >
              <Input
                id={field.id}
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={fields[field.key]}
                aria-invalid={Boolean(errors[field.key])}
                onChange={(event) => updateField(field.key, event.target.value)}
                className="tabular max-w-48"
              />
            </SettingsField>
          ))}
        </div>
      </SettingsFormCard>
    </SettingsSection>
  );
}
