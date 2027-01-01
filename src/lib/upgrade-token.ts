// 本机模式一键升级联网版：短期云端会话 token 的内存覆盖（不写 sessionStorage / safeStorage）。
// 只在一次迁移流程内由升级设备凭据换取，用完立即清空；避免切换为 CLOUD 模式或污染持久登录态。
let upgradeToken: string | null = null;

export function setUpgradeCloudToken(token: string | null): void {
  upgradeToken = token && token.trim() ? token.trim() : null;
}

export function getUpgradeCloudToken(): string {
  return upgradeToken ?? "";
}

export function clearUpgradeCloudToken(): void {
  upgradeToken = null;
}
