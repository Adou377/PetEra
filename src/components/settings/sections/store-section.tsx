"use client";

import { useCallback, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Camera, RotateCcw } from "lucide-react";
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
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/providers/auth-provider";
import { OwnersSection } from "@/components/settings/sections/owners-section";
import { DataPrivacySection } from "@/components/settings/sections/data-privacy-section";
import {
  AVATAR_SIZE,
  AVATAR_SOURCE_MAX_BYTES,
  AVATAR_TARGET_MAX_BYTES,
  resolveAvatarSrc,
} from "@/lib/avatar";

export function StoreSection() {
  return (
    <>
      <SettingsDataGate>
        <StoreForm />
      </SettingsDataGate>
      <OwnersSection />
      <DataPrivacySection />
    </>
  );
}

type StoreFormState = {
  nickname: string;
  avatarDataUrl: string | null;
  storeName: string;
  phone: string;
};

function toFormState(
  store: { storeName: string; phone: string | null },
  user: { name: string; image: string | null } | null
): StoreFormState {
  return {
    nickname: user?.name ?? "",
    avatarDataUrl: resolveAvatarSrc(user?.image),
    storeName: store.storeName,
    phone: store.phone ?? "",
  };
}

/** 居中方形裁切并压缩头像；仅做本地处理，不发起网络请求 */
async function compressAvatar(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("仅支持 JPG / PNG / WebP 图片");
  }
  if (file.size > AVATAR_SOURCE_MAX_BYTES) {
    throw new Error("图片不能超过 5MB");
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("图片无法读取，请换一张"));
      element.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("图片处理失败，请换一张重试");

    const side = Math.min(image.naturalWidth, image.naturalHeight);
    ctx.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      AVATAR_SIZE,
      AVATAR_SIZE
    );

    let quality = 0.85;
    let dataUrl = canvas.toDataURL("image/webp", quality);
    const mime: "image/webp" | "image/jpeg" = dataUrl.startsWith("data:image/webp")
      ? "image/webp"
      : "image/jpeg";
    if (mime === "image/jpeg") dataUrl = canvas.toDataURL("image/jpeg", quality);

    while (approxByteLength(dataUrl) > AVATAR_TARGET_MAX_BYTES && quality > 0.5) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL(mime, quality);
    }
    if (approxByteLength(dataUrl) > AVATAR_TARGET_MAX_BYTES) {
      throw new Error("图片压缩后仍过大，请换一张");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function approxByteLength(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function StoreForm() {
  const { data, mutate } = useSettingsData();
  const { user, refreshSession, notifyAuthChanged } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<StoreFormState>(() => toFormState(data!.store, user));
  const [saved, setSaved] = useState<StoreFormState>(form);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<SettingsSaveOutcome>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dirty = useMemo(
    () =>
      form.nickname !== saved.nickname ||
      form.avatarDataUrl !== saved.avatarDataUrl ||
      form.storeName !== saved.storeName ||
      form.phone !== saved.phone,
    [form, saved]
  );

  // 改动即回到"未保存"，避免上一次的失败提示挂在已经修改过的新内容上
  const updateField = (patch: Partial<StoreFormState>) => {
    setForm((previous) => ({ ...previous, ...patch }));
    setOutcome("idle");
    setErrorMessage(null);
  };

  const handleFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    setAvatarError(null);
    try {
      const dataUrl = await compressAvatar(file);
      updateField({ avatarDataUrl: dataUrl });
    } catch (reason) {
      setAvatarError(reason instanceof Error ? reason.message : "图片处理失败，请换一张重试");
    } finally {
      setUploading(false);
    }
  }, []);

  const reset = useCallback(() => {
    setForm(saved);
    setErrors({});
    setAvatarError(null);
    setOutcome("idle");
    setErrorMessage(null);
  }, [saved]);

  const save = useCallback(async (): Promise<boolean> => {
    const nickname = form.nickname.trim();
    const storeName = form.storeName.trim();
    const phone = form.phone.trim();
    const nextErrors: Record<string, string> = {};
    if (!nickname) nextErrors["account-nickname"] = "请填写昵称";
    if (nickname.length > 30) nextErrors["account-nickname"] = "昵称不超过 30 个字";
    if (!storeName) nextErrors["store-name"] = "请填写门店名称";
    if (storeName.length > 50) nextErrors["store-name"] = "门店名称不超过 50 个字";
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
        storeName,
        phone: phone || null,
        accountProfile: {
          name: nickname,
          avatarDataUrl: form.avatarDataUrl,
        },
      });
      if (!result.ok) throw new Error(result.error);

      // 刷新会话（含 User.image / name）并广播给同客户端其他窗口
      await refreshSession();
      notifyAuthChanged();

      const next: StoreFormState = {
        nickname,
        avatarDataUrl: form.avatarDataUrl,
        storeName,
        phone,
      };
      setForm(next);
      setSaved(next);
      mutate((previous) => ({
        ...previous,
        store: {
          storeName: next.storeName,
          phone: next.phone || null,
        },
      }));
      setOutcome("saved");
      setErrorMessage(null);
      return true;
    } catch (reason) {
      setOutcome("error");
      setErrorMessage(reason instanceof Error ? reason.message : "保存失败");
      return false;
    } finally {
      setPending(false);
    }
  }, [form, mutate, refreshSession, notifyAuthChanged]);

  useUnsavedGuard({ isDirty: dirty, onSave: save });

  const avatarSrc = resolveAvatarSrc(form.avatarDataUrl);

  return (
    <SettingsSection>
      <SettingsFormCard
        title="门店与账号"
        description="账号头像与昵称仅保存在本机，不上传外网"
        dirty={dirty}
        pending={pending}
        outcome={outcome}
        errorMessage={errorMessage}
        onSave={save}
        onReset={reset}
        saveLabel="保存修改"
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-8">
          <div className="space-y-4">
            <div className="text-caption font-medium text-muted-foreground">账号资料</div>
            <div className="flex flex-wrap items-center gap-4">
              <Avatar className="h-14 w-14 transition-all">
                <AvatarImage
                  src={avatarSrc ?? undefined}
                  alt="账号头像预览"
                  className="transition-opacity duration-180"
                />
                <AvatarFallback className="bg-primary-soft text-lg font-semibold text-primary-ink">
                  {form.nickname.trim().slice(0, 1) || "老"}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    loading={uploading}
                    aria-label="上传账号头像"
                    onClick={() => fileRef.current?.click()}
                  >
                    <Camera className="h-3.5 w-3.5" />
                    上传头像
                  </Button>
                  <Button
                    variant="text"
                    size="sm"
                    hoverSurface={false}
                    disabled={!form.avatarDataUrl || uploading}
                    onClick={() => {
                      updateField({ avatarDataUrl: null });
                      setAvatarError(null);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    恢复默认
                  </Button>
                </div>
                <p className="text-caption text-muted-foreground">
                  JPG / PNG / WebP，不超过 5MB，自动裁切为圆形头像
                </p>
                {avatarError ? (
                  <p role="alert" className="text-caption text-destructive">
                    {avatarError}
                  </p>
                ) : null}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="选择账号头像图片"
                className="hidden"
                onChange={handleFileChange}
              />
            </div>

            <SettingsField
              id="account-nickname"
              label="昵称"
              error={errors["account-nickname"]}
            >
              <Input
                id="account-nickname"
                value={form.nickname}
                maxLength={30}
                aria-invalid={Boolean(errors["account-nickname"])}
                placeholder="顶栏显示的称呼"
                className="max-w-md"
                onChange={(event) => updateField({ nickname: event.target.value })}
              />
            </SettingsField>
          </div>

          <div className="space-y-4 border-t border-border/60 pt-5 md:border-l md:border-t-0 md:pl-8 md:pt-0">
            <div className="text-caption font-medium text-muted-foreground">门店资料</div>
            <SettingsField
              id="store-name"
              label="门店名称"
              error={errors["store-name"]}
            >
              <Input
                id="store-name"
                value={form.storeName}
                maxLength={50}
                aria-invalid={Boolean(errors["store-name"])}
                placeholder="例如：宠纪宠物店（中山路店）"
                className="max-w-md"
                onChange={(event) => updateField({ storeName: event.target.value })}
              />
            </SettingsField>

            <SettingsField id="store-phone" label="联系电话">
              <Input
                id="store-phone"
                value={form.phone}
                maxLength={30}
                placeholder="例如：021-12345678"
                className="max-w-md"
                onChange={(event) => updateField({ phone: event.target.value })}
              />
            </SettingsField>
          </div>
        </div>
      </SettingsFormCard>
    </SettingsSection>
  );
}
