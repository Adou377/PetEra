// 下载页目标平台与系统检测（FR-11）：与 scripts/build.cjs 五个产物目标一一对应。
export type DownloadTargetId = "win-x64" | "win-arm64" | "mac-x64" | "mac-arm64" | "mac-universal";

export type DownloadTarget = {
  id: DownloadTargetId;
  label: string;
  archLabel: string;
  /** 安装包文件名后缀（与 build.cjs 输出命名约定一致；部署时按实际产物名可覆盖） */
  fileSuffix: string;
  /** 安装包形态说明（NSIS / dmg 等） */
  note: string;
};

export const DOWNLOAD_TARGETS: DownloadTarget[] = [
  { id: "win-x64", label: "Windows", archLabel: "x64", fileSuffix: "win-x64.exe", note: "NSIS 安装包" },
  { id: "win-arm64", label: "Windows", archLabel: "ARM64", fileSuffix: "win-arm64.exe", note: "NSIS 安装包" },
  { id: "mac-x64", label: "macOS", archLabel: "Intel", fileSuffix: "mac-x64.dmg", note: "dmg 安装镜像" },
  { id: "mac-arm64", label: "macOS", archLabel: "Apple Silicon", fileSuffix: "mac-arm64.dmg", note: "dmg 安装镜像" },
  { id: "mac-universal", label: "macOS", archLabel: "Universal", fileSuffix: "mac-universal.dmg", note: "同时支持 Intel 与 Apple Silicon" },
];

/** 根据浏览器环境推断目标平台；无法判断时返回 null 由用户手动选择 */
export function detectDownloadTarget(input: {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
}): DownloadTargetId | null {
  const ua = input.userAgent ?? "";
  const platform = (input.platform ?? "").toLowerCase();
  const isWindows = /windows/i.test(ua) || platform.includes("win");
  const isMac = /macintosh|mac os x/i.test(ua) || platform.includes("mac");

  if (isWindows) {
    return /arm64|aarch64|windows.*arm/i.test(ua) ? "win-arm64" : "win-x64";
  }
  if (isMac) {
    // 现代 Safari / Chrome 在 Apple Silicon 上会带 arm；未明确时推荐 Universal
    if (/arm64|apple silicon/i.test(ua) || platform.includes("arm")) return "mac-arm64";
    if (/intel/i.test(ua)) return "mac-x64";
    return "mac-universal";
  }
  return null;
}

export function downloadUrlFor(target: DownloadTarget, version: string, baseUrl?: string): string {
  const base = (baseUrl ?? process.env.NEXT_PUBLIC_DOWNLOAD_BASE_URL ?? "/downloads").replace(/\/$/, "");
  const versionTag = version ? `-${version}` : "";
  return `${base}/PetEra-Setup${versionTag}-${target.fileSuffix}`;
}
