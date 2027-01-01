// 数据合规契约（P5-2）：租户/个人数据导出与删除通道。
export type ExportResult =
  | { ok: true; exportedAt: string; data: Record<string, unknown> }
  | { ok: false; error: string };

export type DeleteResult = { ok: true } | { ok: false; error: string };
