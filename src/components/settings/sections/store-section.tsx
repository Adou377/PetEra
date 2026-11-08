"use client";

import { useCallback, useMemo, useState } from "react";
import { updateStoreInfo } from "@/app/(app)/settings/actions";
import { SettingsDataGate, useSettingsData } from "@/components/settings/settings-data-provider";
import { useUnsavedGuard } from "@/components/settings/unsaved-guard";
import {
  SettingsField,
  SettingsFormCard,
  SettingsSection,
  focusInvalidField,
  type SettingsSaveOutcome,
} from "@/components/settings/settings-form";
import { Input } from "@/components/ui/input";

export function StoreSection() {
  return (
    <SettingsDataGate>
      <StoreForm />
    </SettingsDataGate>
  );
}

type StoreFormState = {
  storeName: string;
  phone: string;
  businessHours: string;
};

function toFormState(store: { storeName: string; phone: string | null; businessHours: string | null }): StoreFormState {
  return {
    storeName: store.storeName,
    phone: store.phone ?? "",
    businessHours: store.businessHours ?? "",
  };
}

function StoreForm() {
  const { data, mutate } = useSettingsData();
  const [form, setForm] = useState<StoreFormState>(() => toFormState(data!.store));
  const [saved, setSaved] = useState<StoreFormState>(form);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<SettingsSaveOutcome>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dirty = useMemo(
    () =>
      form.storeName !== saved.storeName ||
      form.phone !== saved.phone ||
      form.businessHours !== saved.businessHours,
    [form, saved]
  );

  // 改动即回到"未保存"，避免上一次的失败提示挂在已经修改过的新内容上
  const updateField = (patch: Partial<StoreFormState>) => {
    setForm((previous) => ({ ...previous, ...patch }));
    setOutcome("idle");
    setErrorMessage(null);
  };

  const reset = useCallback(() => {
    setForm(saved);
    setErrors({});
    setOutcome("idle");
    setErrorMessage(null);
  }, [saved]);

  const save = useCallback(async (): Promise<boolean> => {
    const nextErrors: Record<string, string> = {};
    if (!form.storeName.trim()) nextErrors["store-name"] = "请填写门店名称";
    if (form.storeName.trim().length > 50) nextErrors["store-name"] = "门店名称不超过 50 个字";
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      focusInvalidField(Object.keys(nextErrors)[0]);
      setOutcome("error");
      setErrorMessage("有字段未通过校验，请检查标红项");
      return false;
    }

    setErrors({});
    setPending(true);
    try {
      const result = await updateStoreInfo({
        storeName: form.storeName.trim(),
        phone: form.phone.trim() || null,
        businessHours: form.businessHours.trim() || null,
      });
      if (!result.ok) throw new Error(result.error);

      const next = {
        storeName: form.storeName.trim(),
        phone: form.phone.trim(),
        businessHours: form.businessHours.trim(),
      };
      setForm(next);
      setSaved(next);
      mutate((previous) => ({
        ...previous,
        store: {
          storeName: next.storeName,
          phone: next.phone || null,
          businessHours: next.businessHours || null,
        },
      }));
      setOutcome("saved");
      setErrorMessage(null);
      return true;
    } catch (reason) {
      setOutcome("error");
      setErrorMessage(reason instanceof Error ? reason.message : "门店信息保存失败");
      return false;
    } finally {
      setPending(false);
    }
  }, [form, mutate]);

  useUnsavedGuard({ isDirty: dirty, onSave: save });

  return (
    <SettingsSection>
      <SettingsFormCard
        title="门店信息"
        description="门店名称会出现在小票、报表与提醒文案中；修改后立即对后续单据生效，历史单据保持不变。"
        dirty={dirty}
        pending={pending}
        outcome={outcome}
        errorMessage={errorMessage}
        onSave={save}
        onReset={reset}
        saveLabel="保存门店信息"
      >
        <div className="space-y-4">
          <SettingsField
            id="store-name"
            label="门店名称"
            hint="建议使用对外展示的完整店名，不超过 50 个字。"
            error={errors["store-name"]}
          >
            <Input
              id="store-name"
              value={form.storeName}
              maxLength={50}
              aria-invalid={Boolean(errors["store-name"])}
              placeholder="例如：宠纪宠物店（中山路店）"
              onChange={(event) => updateField({ storeName: event.target.value })}
            />
          </SettingsField>

          <SettingsField id="store-phone" label="联系电话" hint="选填，用于小票与对外展示。">
            <Input
              id="store-phone"
              value={form.phone}
              maxLength={30}
              placeholder="例如：021-12345678"
              onChange={(event) => updateField({ phone: event.target.value })}
            />
          </SettingsField>

          <SettingsField
            id="store-hours"
            label="营业时间"
            hint="选填，按门店习惯填写即可，例如「09:00-21:00」。"
          >
            <Input
              id="store-hours"
              value={form.businessHours}
              maxLength={50}
              placeholder="例如：09:00-21:00"
              onChange={(event) => updateField({ businessHours: event.target.value })}
            />
          </SettingsField>
        </div>
      </SettingsFormCard>
    </SettingsSection>
  );
}
