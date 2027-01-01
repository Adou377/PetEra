// 审计日志契约（系统设置 · 门店与账号 · 审计日志）。
// 仅云端模式按当前门店查询；服务端已完成目标/操作人解析与手机号脱敏，前端不做二次拼接。
export type AuditLogView = {
  id: string;
  actorName: string;
  action: string;
  actionLabel: string;
  /** 目标的人类可读名称（成员名 / 门店名 / 脱敏手机号 / 资损类型），无目标时为 null */
  targetLabel: string | null;
  /** 由动作与 detail 生成的摘要；不回显原始 detail（如邀请密钥） */
  summary: string | null;
  createdAt: string;
};

export type AuditLogFilter = {
  /** 最近 N 天（默认 7，范围 1~365） */
  days?: number;
  /** 关键词：动作代码 / 动作中文名 / 操作人 / 目标 / 摘要 */
  keyword?: string;
  skip?: number;
  take?: number;
};

export type AuditLogListResult = { logs: AuditLogView[]; total: number };
