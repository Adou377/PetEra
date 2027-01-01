// 公开 Web 站点地址解析（P2-11）：桌面端打包后 window.location.origin 为 app://bundle，
// 不能直接拼邀请链接；优先使用部署配置的 NEXT_PUBLIC_APP_URL，其次同源 HTTP(S) 页面。
export function resolvePublicWebBase(): string {
  const configured = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (configured && /^https?:\/\//i.test(configured)) return configured;
  if (typeof window !== "undefined" && /^https?:\/\//i.test(window.location.origin)) {
    return window.location.origin;
  }
  return "";
}

/** 生成邀请落地页链接；无法解析公开站点时返回 null（由 UI 展示邀请码与指引） */
export function buildInviteUrl(inviteKey: string): string | null {
  const base = resolvePublicWebBase();
  if (!base) return null;
  return `${base}/cloud?invite=${encodeURIComponent(inviteKey)}`;
}
