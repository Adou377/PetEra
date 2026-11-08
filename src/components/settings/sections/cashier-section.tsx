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

type SwitchKey = "reminder" | "discount";
type SwitchStatus = { tone: "pending" | "saved" | "error"; text: string };

function CashierForm() {
  const { data, mutate } = useSettingsData();
  const [reminderEnabled, setReminderEnabled] = useState(data!.prefs.reminderEnabled);
  const [allowManualDiscount, setAllowManualDiscount] = useState(data!.prefs.allowManualDiscount);
  const [pendingKey, setPendingKey] = useState<SwitchKey | null>(null);
  const [switchStatus, setSwitchStatus] = useState<Partial<Record<SwitchKey, SwitchStatus>>>({});

  const [deposit, setDeposit] = useState(() =>
    String(Number(data!.billing.boardingDefaultDeposit.toFixed(2)))
  );
  const [savedDeposit, setSavedDeposit] = useState(deposit);
  const [depositError, setDepositError] = useState<string | undefined>();
  const [depositPending, setDepositPending] = useState(false);
  const [outcome, setOutcome] = useState<SettingsSaveOutcome>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const depositDirty = deposit !== savedDeposit;

  const updateDeposit = (value: string) => {
    setDeposit(value);
    setOutcome("idle");
    setErrorMessage(null);
  };

  const toggle = async (key: SwitchKey, next: boolean) => {
    if (pendingKey) return;
    const previous = key === "reminder" ? reminderEnabled : allowManualDiscount;

    // 乐观更新：先给反馈，失败再回滚，成功不弹 toast
    if (key === "reminder") setReminderEnabled(next);
    else setAllowManualDiscount(next);
    setPendingKey(key);
    setSwitchStatus((status) => ({ ...status, [key]: { tone: "pending", text: "保存中…" } }));

    try {
      const result = key === "reminder"
        ? await updatePrefs({ reminderEnabled: next })
        : await updatePrefs({ allowManualDiscount: next });
      if (!result.ok) throw new Error(result.error);

      mutate((previousData) => ({
        ...previousData,
        prefs:
          key === "reminder"
            ? { ...previousData.prefs, reminderEnabled: next }
            : { ...previousData.prefs, allowManualDiscount: next },
      }));
      setSwitchStatus((status) => ({ ...status, [key]: { tone: "saved", text: "已保存" } }));
    } catch (reason) {
      if (key === "reminder") setReminderEnabled(previous);
      else setAllowManualDiscount(previous);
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

  const saveDeposit = useCallback(async (): Promise<boolean> => {
    const value = Number(deposit);
    if (!Number.isFinite(value) || value < 0) {
      setDepositError("寄养默认押金需为不小于 0 的数字");
      focusInvalidField("cashier-deposit");
      setOutcome("error");
      setErrorMessage("寄养默认押金需为不小于 0 的数字");
      return false;
    }
    if (value > 100000) {
      setDepositError("寄养默认押金不能超过 100000 元");
      focusInvalidField("cashier-deposit");
      setOutcome("error");
      setErrorMessage("寄养默认押金不能超过 100000 元");
      return false;
    }

    setDepositError(undefined);
    setDepositPending(true);
    try {
      const normalized = Math.round(value * 100) / 100;
      const result = await updateBillingRules({ boardingDefaultDeposit: normalized });
      if (!result.ok) throw new Error(result.error);

      const next = String(normalized);
      setDeposit(next);
      setSavedDeposit(next);
      mutate((previous) => ({
        ...previous,
        billing: { ...previous.billing, boardingDefaultDeposit: normalized },
      }));
      setOutcome("saved");
      setErrorMessage(null);
      return true;
    } catch (reason) {
      setOutcome("error");
      setErrorMessage(reason instanceof Error ? reason.message : "押金设置保存失败");
      return false;
    } finally {
      setDepositPending(false);
    }
  }, [deposit, mutate]);

  useUnsavedGuard({ isDirty: depositDirty, onSave: saveDeposit });

  return (
    <SettingsSection>
      <SettingsCard
        title="收银台偏好"
        description="以下开关切换后立即生效并自动保存，不需要再点保存。"
      >
        <div className="divide-y divide-border/50">
          <SwitchField
            label="智能提醒"
            description="启动时自动扫描会员生日、疫苗到期、寄养到期与会员权益到期。关闭后不再生成新提醒，已有提醒保留。"
            checked={reminderEnabled}
            onCheckedChange={(next) => toggle("reminder", next)}
            disabled={pendingKey === "reminder"}
            status={switchStatus.reminder}
          />
          <SwitchField
            label="店员手动折扣 / 抹零"
            description="开启后，店员可在收银台对单行改折扣、对整单抹零；老板始终拥有该权限。关闭后店员端不显示入口，提交的折扣也会被服务端忽略。"
            checked={allowManualDiscount}
            onCheckedChange={(next) => toggle("discount", next)}
            disabled={pendingKey === "discount"}
            status={switchStatus.discount}
          />
        </div>
      </SettingsCard>

      <SettingsFormCard
        title="寄养默认押金"
        description="新建寄养单时自动带出的押金金额，可在此基础上手动调整；修改后需点下方「保存押金设置」才生效。"
        dirty={depositDirty}
        pending={depositPending}
        outcome={outcome}
        errorMessage={errorMessage}
        onSave={saveDeposit}
        onReset={() => {
          setDeposit(savedDeposit);
          setDepositError(undefined);
          setOutcome("idle");
          setErrorMessage(null);
        }}
        saveLabel="保存押金设置"
      >
        <SettingsField
          id="cashier-deposit"
          label="默认押金（元）"
          hint="填 0 表示默认不收取押金。"
          error={depositError}
        >
          <Input
            id="cashier-deposit"
            type="number"
            inputMode="decimal"
            min={0}
            value={deposit}
            aria-invalid={Boolean(depositError)}
            onChange={(event) => updateDeposit(event.target.value)}
            className="tabular max-w-48"
          />
        </SettingsField>
      </SettingsFormCard>
    </SettingsSection>
  );
}
