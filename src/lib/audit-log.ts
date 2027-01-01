// 审计日志展示口径（唯一实现）：动作中文名、目标脱敏与摘要生成。
// 安全约束：detail 可能含邀请链接密钥（inviteKey）等敏感字段，摘要一律不回显原始 detail。
export const AUDIT_ACTION_LABELS = {
  INVITATION_CREATE: "创建邀请",
  INVITATION_ACCEPT: "接受邀请",
  INVITATION_REVOKE: "撤销邀请",
  MEMBER_REMOVE: "移除成员",
  STORE_CREATE: "新建门店",
  STORE_SWITCH: "切换门店",
  DATA_EXPORT: "导出业务数据",
  DATA_DELETE: "删除门店数据",
  ACCOUNT_EXPORT: "导出账号资料",
  ACCOUNT_DELETE: "注销账号",
  LOCAL_IMPORT: "导入本机数据",
  LOSS_ALERT: "资损告警",
} as const satisfies Record<string, string>;

const LOSS_KIND_LABELS: Record<string, string> = {
  RECONCILIATION_DIFF: "对账差异",
  NEGATIVE_BALANCE: "负余额",
  DUPLICATE_DEDUCTION: "重复扣减",
  STATUS_ROLLBACK: "状态回滚",
};

export function auditActionLabel(action: string): string {
  return (AUDIT_ACTION_LABELS as Record<string, string>)[action] ?? action;
}

export function lossAlertKindLabel(kind: string): string {
  return LOSS_KIND_LABELS[kind] ?? kind;
}

/** 手机号脱敏：11 位手机号保留前 3 后 4，其余原样返回 */
export function maskAuditPhone(value: string): string {
  return /^\d{11}$/.test(value) ? `${value.slice(0, 3)}****${value.slice(7)}` : value;
}

function asRecord(detail: unknown): Record<string, unknown> | null {
  if (typeof detail === "string") {
    try {
      const parsed: unknown = JSON.parse(detail);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return detail && typeof detail === "object" && !Array.isArray(detail)
    ? (detail as Record<string, unknown>)
    : null;
}

/** 由动作 + detail 生成一句可读摘要；未知动作或缺失字段返回 null，绝不透传原始 detail */
export function auditSummary(action: string, detail: unknown): string | null {
  const data = asRecord(detail) ?? {};
  switch (action) {
    case "DATA_EXPORT": {
      const tables = typeof data.tables === "number" && data.tables > 0 ? data.tables : null;
      return tables ? `导出 ${tables} 张业务表` : "导出本店业务数据";
    }
    case "DATA_DELETE": {
      const name = typeof data.storeName === "string" ? data.storeName.trim() : "";
      return name ? `删除门店「${name}」全部业务数据` : "删除门店全部业务数据";
    }
    case "STORE_CREATE": {
      const name = typeof data.name === "string" ? data.name.trim() : "";
      return name ? `创建门店「${name}」` : "创建门店";
    }
    case "LOCAL_IMPORT": {
      const source = typeof data.localStoreName === "string" ? data.localStoreName.trim() : "";
      const tableCount = Array.isArray(data.tables) ? data.tables.length : 0;
      const parts: string[] = [];
      if (source) parts.push(`来源「${source}」`);
      if (tableCount > 0) parts.push(`${tableCount} 张表`);
      return parts.length > 0 ? `导入本机数据（${parts.join("，")}）` : "导入本机数据";
    }
    case "LOSS_ALERT": {
      const text = typeof data.detail === "string" ? data.detail.trim() : "";
      return text ? text.slice(0, 120) : "触发资损告警";
    }
    case "INVITATION_CREATE":
      return "邀请对方成为本店老板（30 天有效）";
    case "INVITATION_ACCEPT":
      return "受邀人已接受邀请并加入门店";
    case "INVITATION_REVOKE":
      return "撤销未接受的邀请";
    case "MEMBER_REMOVE":
      return "移除共管老板并吊销其本店会话";
    case "STORE_SWITCH":
      return "切换当前操作门店";
    case "ACCOUNT_EXPORT":
      return "导出本人账号资料";
    case "ACCOUNT_DELETE":
      return "注销账号并停止登录";
    default:
      return null;
  }
}
