"use client";

import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";
import { Input } from "@/components/ui/input";
import { LevelBadge } from "@/components/members/level-badge";
import { resolveLevelVisuals } from "@/lib/member-level-visual";
import type { MemberLevelConfig } from "@/lib/member-level";
import { centsToYuanInput, formatYuanText } from "@/lib/format";

// 等级编辑草稿：金额用「元」字符串，便于表单输入；保存时统一转「分」
export type LevelDraft = {
  key: string;
  label: string;
  rechargeYuan: string;
  renewYuan: string;
  serviceDiscount: string;
  productDiscount: string;
  boardingDiscount: string;
};

export type LevelField =
  | "label"
  | "recharge"
  | "renew"
  | "service"
  | "product"
  | "boarding"
  | "key";

/** 整表校验的错误都定位到具体行与字段，便于行内标红和滚动聚焦 */
export type LevelValidationError = {
  key: string;
  field: LevelField;
  message: string;
};

export function toLevelDrafts(levels: MemberLevelConfig[]): LevelDraft[] {
  return levels.map((level) => ({
    key: level.key,
    label: level.label,
    rechargeYuan: String(level.rechargeThreshold / 100),
    renewYuan: String(level.renewThreshold / 100),
    serviceDiscount: String(level.serviceDiscount),
    productDiscount: String(level.productDiscount),
    boardingDiscount: String(level.boardingDiscount),
  }));
}

// 生成稳定且唯一的等级 key（创建后不再变更）
function createLevelKey(existing: Set<string>): string {
  let key = "";
  do {
    key = `LV_${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 6)}`.toUpperCase();
  } while (existing.has(key));
  return key;
}

// 统一短形式：0.95 →「9.5 折」，1 →「无折扣」，避免长小数把列撑破
function formatDiscount(raw: string): string {
  const value = Number(raw);
  if (!Number.isFinite(value)) return "—";
  if (value === 1) return "无折扣";
  return `${Number((value * 10).toFixed(2))} 折`;
}

/**
 * 「完成」前对整表做校验：
 * 1. 先按充值门槛（分）升序排序，再校验门槛唯一且严格递增；
 * 2. 基础等级（baseKey）门槛必须为 0，且排序后必须是最低门槛；
 * 3. 名称、金额、折扣做字段级校验，错误定位到具体行与字段。
 */
export function validateLevelCommit(
  drafts: LevelDraft[],
  editedKey: string,
  baseKey: string
): LevelValidationError | null {
  if (drafts.length === 0) {
    return { key: editedKey, field: "key", message: "至少保留 1 个会员等级" };
  }
  if (new Set(drafts.map((level) => level.key)).size !== drafts.length) {
    return {
      key: editedKey,
      field: "key",
      message: "等级内部编号重复，请刷新页面后重试",
    };
  }

  const index = drafts.findIndex((level) => level.key === editedKey);
  if (index < 0) return null;
  const draft = drafts[index]!;
  const base = drafts.find((level) => level.key === baseKey);
  if (!base) {
    return { key: editedKey, field: "key", message: "基础等级缺失，请刷新页面后重试" };
  }
  const failEdited = (
    field: LevelField,
    message: string
  ): LevelValidationError => ({ key: editedKey, field, message });

  const label = draft.label.trim();
  if (!label) return failEdited("label", "等级名称不能为空");
  if (label.length > 20) return failEdited("label", "等级名称最长 20 字");
  const sameLabel = drafts.find(
    (other, idx) => idx !== index && other.label.trim() === label
  );
  if (sameLabel) {
    return failEdited("label", `等级名称与「${sameLabel.label.trim()}」重复`);
  }

  const discountFields: Array<[LevelField, string, string]> = [
    ["service", "服务", draft.serviceDiscount],
    ["product", "商品", draft.productDiscount],
    ["boarding", "寄养", draft.boardingDiscount],
  ];
  for (const [field, name, raw] of discountFields) {
    const rate = Number(raw);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 1) {
      return failEdited(field, `${name}折扣需大于 0 且不超过 1`);
    }
  }

  // 所有行的数值先合法化，排序才有意义
  for (const level of drafts) {
    const levelLabel = level.label.trim() || "未命名等级";
    const recharge = Number(level.rechargeYuan);
    const renew = Number(level.renewYuan);
    if (!Number.isFinite(recharge) || recharge < 0) {
      return {
        key: level.key,
        field: "recharge",
        message: `「${levelLabel}」的充值门槛需为不小于 0 的数字`,
      };
    }
    if (!Number.isFinite(renew) || renew < 0) {
      return {
        key: level.key,
        field: "renew",
        message: `「${levelLabel}」的保级门槛需为不小于 0 的数字`,
      };
    }
  }

  // 先按数值排序，再校验唯一与递增：不再依赖表格的显示顺序
  const ordered = drafts
    .map((level, position) => ({
      level,
      position,
      cents: Math.round(Number(level.rechargeYuan) * 100),
    }))
    .sort((a, b) => a.cents - b.cents || a.position - b.position);

  for (let i = 1; i < ordered.length; i++) {
    const previous = ordered[i - 1]!;
    const current = ordered[i]!;
    if (current.cents === previous.cents) {
      const previousLabel = previous.level.label.trim() || "未命名等级";
      const currentLabel = current.level.label.trim() || "未命名等级";
      return {
        key: [previous.level.key, current.level.key].includes(editedKey)
          ? editedKey
          : current.level.key,
        field: "recharge",
        message: `充值门槛需唯一且按数值递增：「${previousLabel}」与「${currentLabel}」都是 ${formatYuanText(
          String(current.cents / 100)
        )}`,
      };
    }
  }

  const baseLabel = base.label.trim() || "未命名等级";
  const baseCents = Math.round(Number(base.rechargeYuan) * 100);
  if (baseCents !== 0) {
    return {
      key: baseKey,
      field: "recharge",
      message: `基础等级「${baseLabel}」的充值门槛必须为 0`,
    };
  }
  const lowest = ordered[0]!;
  if (lowest.level.key !== baseKey) {
    return {
      key: baseKey,
      field: "recharge",
      message: `基础等级「${baseLabel}」必须是最低门槛，当前最低的是「${
        lowest.level.label.trim() || "未命名等级"
      }」（${formatYuanText(String(lowest.cents / 100))}）`,
    };
  }

  return null;
}

/** 只滚动/聚焦当前可见布局中的那个输入，避免隐藏布局里的重复节点抢焦点 */
export function focusLevelField(key: string, field: LevelField) {
  for (const containerId of [`level-row-${key}`, `level-card-${key}`]) {
    const container = document.getElementById(containerId);
    if (!container || container.getClientRects().length === 0) continue;
    if (field !== "key") {
      container
        .querySelector<HTMLElement>(`[data-level-field="${field}"]`)
        ?.focus({ preventScroll: true });
    }
    container.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }
}

// 前端预校验 + 转换为契约 payload（按充值门槛升序）
export function draftsToLevelConfigs(
  drafts: LevelDraft[]
): { ok: true; levels: MemberLevelConfig[] } | { ok: false; error: string } {
  if (drafts.length === 0) {
    return { ok: false, error: "至少保留 1 个会员等级" };
  }

  const payload: MemberLevelConfig[] = [];
  for (const draft of drafts) {
    const key = draft.key.trim();
    if (!key) return { ok: false, error: "等级数据异常，请刷新页面后重试" };
    const label = draft.label.trim();
    if (!label) return { ok: false, error: "会员等级名称不能为空" };

    const rechargeYuan = Number(draft.rechargeYuan);
    const renewYuan = Number(draft.renewYuan);
    if (!Number.isFinite(rechargeYuan) || rechargeYuan < 0) {
      return { ok: false, error: `${label} 的充值门槛不合法` };
    }
    if (!Number.isFinite(renewYuan) || renewYuan < 0) {
      return { ok: false, error: `${label} 的保级门槛不合法` };
    }

    const rates = [
      Number(draft.serviceDiscount),
      Number(draft.productDiscount),
      Number(draft.boardingDiscount),
    ];
    if (rates.some((rate) => !Number.isFinite(rate) || rate <= 0 || rate > 1)) {
      return { ok: false, error: `${label} 的折扣率需在 0-1 之间` };
    }

    payload.push({
      key,
      label,
      rechargeThreshold: Math.round(rechargeYuan * 100),
      renewThreshold: Math.round(renewYuan * 100),
      serviceDiscount: rates[0],
      productDiscount: rates[1],
      boardingDiscount: rates[2],
    });
  }

  if (new Set(payload.map((level) => level.key)).size !== payload.length) {
    return { ok: false, error: "等级内部编号重复，请刷新页面后重试" };
  }
  if (new Set(payload.map((level) => level.label)).size !== payload.length) {
    return { ok: false, error: "会员等级名称不能重复" };
  }

  const ordered = [...payload].sort(
    (a, b) => a.rechargeThreshold - b.rechargeThreshold
  );
  if (ordered[0].rechargeThreshold !== 0) {
    return { ok: false, error: "基础等级的充值门槛必须为 0" };
  }
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const current = ordered[i];
    if (current.rechargeThreshold <= prev.rechargeThreshold) {
      return {
        ok: false,
        error: `充值门槛需唯一且按数值递增：「${prev.label}」与「${current.label}」冲突`,
      };
    }
  }

  return { ok: true, levels: ordered };
}

/**
 * 等级与折扣编辑器（列表/表格形态）。
 * - 一行一个等级：名称、充值/保级门槛、三档折扣、编辑/删除
 * - 行内编辑，同一时间只编辑一行；点「完成」即整表校验并立即保存
 * - 取消只回滚当前行；新增行取消直接移除
 * - 数量多时表格内滚动；窄窗口降级为紧凑行，不做横向滚动
 */
export type MemberLevelsEditorHandle = {
  /** 供页面层统一未保存守卫调用：完成当前行编辑并保存 */
  finishEdit: () => Promise<boolean>;
};

type MemberLevelsEditorProps = {
  title?: string;
  description?: string;
  levels: LevelDraft[];
  /** 基础等级的 key：排序后仍以它为准标记「基础」，而不是表格行号 */
  baseKey: string;
  onChange: (levels: LevelDraft[]) => void;
  /** 「完成」时由页面执行整表校验 + 落库，返回 false 则停留在编辑态 */
  onCommit: (key: string) => Promise<boolean>;
  onRequestDelete: (level: LevelDraft) => void;
  onEditingChange?: (editing: boolean) => void;
  pending?: boolean;
  rowError?: LevelValidationError | null;
  footer?: ReactNode;
};

export const MemberLevelsEditor = forwardRef<
  MemberLevelsEditorHandle,
  MemberLevelsEditorProps
>(function MemberLevelsEditor(
  {
    title,
    description,
    levels,
    baseKey,
    onChange,
    onCommit,
    onRequestDelete,
    onEditingChange,
    pending = false,
    rowError = null,
    footer,
  },
  ref
) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingBackup, setEditingBackup] = useState<LevelDraft | null>(null);
  const [editingIsNew, setEditingIsNew] = useState(false);

  // 撤销后行可能已被移除，用一个派生值判断是否仍有行处于编辑态
  const activeEditingKey = levels.some((level) => level.key === editingKey)
    ? editingKey
    : null;

  useEffect(() => {
    onEditingChange?.(activeEditingKey !== null);
  }, [activeEditingKey, onEditingChange]);

  // 新增/进入编辑时把当前行滚到可视范围内（列表较长时尤其重要）
  useEffect(() => {
    if (!activeEditingKey) return;
    const candidates = [
      document.getElementById(`level-row-${activeEditingKey}`),
      document.getElementById(`level-card-${activeEditingKey}`),
    ];
    candidates
      .find((element) => element && element.getClientRects().length > 0)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeEditingKey]);

  const clearEditing = () => {
    setEditingKey(null);
    setEditingBackup(null);
    setEditingIsNew(false);
  };

  const updateLevel = (index: number, patch: Partial<LevelDraft>) => {
    onChange(
      levels.map((level, idx) => (idx === index ? { ...level, ...patch } : level))
    );
  };

  const startEdit = (level: LevelDraft) => {
    if (activeEditingKey) return;
    setEditingKey(level.key);
    setEditingBackup({ ...level });
    setEditingIsNew(false);
  };

  // 「完成」= 整表校验 + 立即保存；失败时保持编辑态与输入内容
  const finishEdit = useCallback(async (): Promise<boolean> => {
    if (!editingKey) return true;
    const exists = levels.some((level) => level.key === editingKey);
    if (!exists) {
      clearEditing();
      return true;
    }
    const saved = await onCommit(editingKey);
    if (!saved) return false;
    clearEditing();
    return true;
  }, [editingKey, levels, onCommit]);

  // 未保存守卫由页面层统一注册（同一页可能与会员规则卡同时有改动），
  // 这里只把「完成当前行编辑」的能力暴露给页面层串行调用。
  useImperativeHandle(ref, () => ({ finishEdit }), [finishEdit]);

  const cancelEdit = () => {
    if (editingIsNew) {
      onChange(levels.filter((level) => level.key !== editingKey));
    } else if (editingBackup) {
      onChange(
        levels.map((level) =>
          level.key === editingKey ? editingBackup : level
        )
      );
    }
    clearEditing();
  };

  // 新建草稿：默认追加在最高门槛之后（+100 元），保存后按门槛自动重排
  const buildDraft = (rechargeCents: number): LevelDraft => {
    const existing = new Set(levels.map((level) => level.key));
    const yuan = centsToYuanInput(rechargeCents);
    return {
      key: createLevelKey(existing),
      label: `新等级 ${levels.length + 1}`,
      rechargeYuan: yuan,
      renewYuan: yuan,
      serviceDiscount: "1",
      productDiscount: "1",
      boardingDiscount: "1",
    };
  };

  const addLevel = () => {
    if (activeEditingKey) return;
    const last = levels[levels.length - 1];
    const lastValue = Number(last?.rechargeYuan ?? 0);
    const lastCents = Number.isFinite(lastValue) ? Math.max(0, Math.round(lastValue * 100)) : 0;
    const draft = buildDraft(lastCents + 10000);
    onChange([...levels, draft]);
    setEditingKey(draft.key);
    setEditingBackup(null);
    setEditingIsNew(true);
  };

  const isEditing = (level: LevelDraft) => activeEditingKey === level.key;

  // 实时徽章预览：对草稿数组求值（与后端同一套派生逻辑，改名/改门槛即时反映颜色与顺序）
  const previewLevels = useMemo(
    () =>
      levels
        .map((level) => ({
          key: level.key,
          label: level.label.trim() || level.key,
          cents: Math.round(Number(level.rechargeYuan) * 100),
        }))
        .sort((a, b) => a.cents - b.cents)
        .map(({ key, label }) => ({ key, label })),
    [levels]
  );
  const previewVisuals = useMemo(
    () => resolveLevelVisuals(previewLevels),
    [previewLevels]
  );
  const previewRanks = useMemo(
    () => new Map(previewLevels.map((level, index) => [level.key, index])),
    [previewLevels]
  );

  const renderPreview = (level: LevelDraft) => {
    const visual = previewVisuals.get(level.key);
    if (!visual) return null;
    return (
      <LevelBadge
        level={level.key}
        label={level.label.trim() || "未命名等级"}
        family={visual.family}
        craft={visual.craft}
        mix={visual.mix}
        total={previewLevels.length}
        rank={previewRanks.get(level.key) ?? 0}
        variant="card"
        className="max-w-full shrink-0"
      />
    );
  };

  return (
    <div className="rounded-xl bg-card p-6 ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {title ? (
          <h2 className="relative text-body font-medium pr-5">
            {title}
            {description ? <Hint>{description}</Hint> : null}
          </h2>
        ) : (
          <Hint inline label="等级规则说明">门槛需唯一，保存后按门槛从低到高重排</Hint>
        )}
        <Button
          type="button"
          variant="outline"
          size="md"
          onClick={addLevel}
          disabled={pending || activeEditingKey !== null}
          className="shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          新增等级
        </Button>
      </div>

      {/* 常规窗口：一行一个等级，列对齐便于横向比较 */}
      <div className="mt-4 hidden xl:block">
        <div className="max-h-[26rem] overflow-x-hidden overflow-y-auto rounded-lg border border-border/60">
          <table className="w-full table-fixed text-body">
            {/* 等级标识列弹性占满剩余宽度；门槛列按 5 位数留足宽度；折扣列保证编辑输入框完整显示；操作列仅容纳图标按钮 */}
            <colgroup>
              <col />
              <col className="w-[13%]" />
              <col className="w-[13%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[84px]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-card text-caption text-muted-foreground">
              <tr className="border-b border-border/60">
                <th className="px-3 py-2.5 text-center font-medium">等级标识</th>
                <th className="whitespace-nowrap px-2 py-2.5 text-center font-medium">充值门槛</th>
                <th className="whitespace-nowrap px-2 py-2.5 text-center font-medium">保级门槛</th>
                <th className="whitespace-nowrap px-1.5 py-2.5 text-center font-medium">服务折扣</th>
                <th className="whitespace-nowrap px-1.5 py-2.5 text-center font-medium">商品折扣</th>
                <th className="whitespace-nowrap px-1.5 py-2.5 text-center font-medium">寄养折扣</th>
                <th className="px-3 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {levels.map((level, index) => {
                const isBase = level.key === baseKey;
                const error = rowError?.key === level.key ? rowError : null;
                if (isEditing(level)) {
                  return (
                    <Fragment key={level.key}>
                      <tr
                        id={`level-row-${level.key}`}
                        className="border-b border-border/40 last:border-0"
                      >
                        <td className="px-2 py-1.5 text-center">
                          <div className="flex flex-col items-center gap-1.5">
                            <Input
                              value={level.label}
                              maxLength={20}
                              disabled={pending}
                              aria-label="等级名称"
                              aria-invalid={error?.field === "label"}
                              data-level-field="label"
                              className="min-w-0 text-center"
                              onChange={(event) =>
                                updateLevel(index, { label: event.target.value })
                              }
                            />
                            {renderPreview(level)}
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step={0.01}
                            disabled={isBase || pending}
                            value={level.rechargeYuan}
                            aria-label="充值门槛（元）"
                            aria-invalid={error?.field === "recharge"}
                            data-level-field="recharge"
                            className="tabular min-w-0 px-2 text-center"
                            onChange={(event) =>
                              updateLevel(index, { rechargeYuan: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step={0.01}
                            disabled={isBase || pending}
                            value={level.renewYuan}
                            aria-label="保级门槛（元）"
                            aria-invalid={error?.field === "renew"}
                            data-level-field="renew"
                            className="tabular min-w-0 px-2 text-center"
                            onChange={(event) =>
                              updateLevel(index, { renewYuan: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={1}
                            step={0.01}
                            disabled={pending}
                            value={level.serviceDiscount}
                            aria-label="服务折扣率"
                            aria-invalid={error?.field === "service"}
                            data-level-field="service"
                            className="tabular px-2 text-center"
                            onChange={(event) =>
                              updateLevel(index, { serviceDiscount: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={1}
                            step={0.01}
                            disabled={pending}
                            value={level.productDiscount}
                            aria-label="商品折扣率"
                            aria-invalid={error?.field === "product"}
                            data-level-field="product"
                            className="tabular px-2 text-center"
                            onChange={(event) =>
                              updateLevel(index, { productDiscount: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={1}
                            step={0.01}
                            disabled={pending}
                            value={level.boardingDiscount}
                            aria-label="寄养折扣率"
                            aria-invalid={error?.field === "boarding"}
                            data-level-field="boarding"
                            className="tabular px-2 text-center"
                            onChange={(event) =>
                              updateLevel(index, { boardingDiscount: event.target.value })
                            }
                          />
                        </td>
                        <td className="px-1.5 py-1.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="primary"
                              size="md" iconOnly
                              title="完成并保存"
                              aria-label="完成并保存"
                              onClick={() => void finishEdit()}
                              disabled={pending}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="md" iconOnly
                              title="取消编辑"
                              aria-label="取消编辑"
                              onClick={cancelEdit}
                              disabled={pending}
                            >
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {error ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-3 pb-2 pt-0 text-center text-caption text-destructive"
                          >
                            {error.message}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                }
                return (
                  <tr
                    key={level.key}
                    id={`level-row-${level.key}`}
                    className="border-b border-border/40 last:border-0"
                  >
                    <td className="px-3 py-2.5 text-center">
                      <div className="flex min-w-0 items-center justify-center">
                        {renderPreview(level)}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-center tabular">
                      {formatYuanText(level.rechargeYuan)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-center tabular">
                      {formatYuanText(level.renewYuan)}
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-2.5 text-center tabular">
                      {formatDiscount(level.serviceDiscount)}
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-2.5 text-center tabular">
                      {formatDiscount(level.productDiscount)}
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-2.5 text-center tabular">
                      {formatDiscount(level.boardingDiscount)}
                    </td>
                    <td className="px-1.5 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="md" iconOnly
                          title="编辑该等级"
                          aria-label="编辑该等级"
                          onClick={() => startEdit(level)}
                          disabled={pending || activeEditingKey !== null}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        {!isBase ? (
                          <Button
                          danger
                            type="button"
                            variant="outline"
                            size="md" iconOnly
                            title="删除该等级"
                            aria-label="删除该等级"
                            onClick={() => onRequestDelete(level)}
                            disabled={pending || activeEditingKey !== null}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 窄窗口：降级为紧凑行，不出现横向滚动 */}
      <div className="mt-4 space-y-2 xl:hidden">
        {levels.map((level, index) => {
          const isBase = level.key === baseKey;
          const error = rowError?.key === level.key ? rowError : null;
          if (isEditing(level)) {
            return (
              <div
                key={level.key}
                id={`level-card-${level.key}`}
                className="rounded-lg border border-border/60 p-3"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-caption text-muted-foreground">编辑等级</span>
                  <div className="flex items-center gap-1">
                    {renderPreview(level)}
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      onClick={() => void finishEdit()}
                      disabled={pending}
                    >
                      <Check className="h-3.5 w-3.5" />
                      完成
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="md" iconOnly
                      title="取消编辑"
                      aria-label="取消编辑"
                      onClick={cancelEdit}
                      disabled={pending}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="block space-y-1 text-caption text-muted-foreground">
                    <span>等级名称</span>
                    <Input
                      value={level.label}
                      maxLength={20}
                      disabled={pending}
                      aria-label="等级名称"
                      aria-invalid={error?.field === "label"}
                      data-level-field="label"
                      onChange={(event) =>
                        updateLevel(index, { label: event.target.value })
                      }
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block min-w-0 space-y-1 text-caption text-muted-foreground">
                      <span>充值门槛（元）</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step={0.01}
                        disabled={isBase || pending}
                        value={level.rechargeYuan}
                        aria-label="充值门槛（元）"
                        aria-invalid={error?.field === "recharge"}
                        data-level-field="recharge"
                        className="tabular"
                        onChange={(event) =>
                          updateLevel(index, { rechargeYuan: event.target.value })
                        }
                      />
                    </label>
                    <label className="block min-w-0 space-y-1 text-caption text-muted-foreground">
                      <span>保级门槛（元）</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step={0.01}
                        disabled={isBase || pending}
                        value={level.renewYuan}
                        aria-label="保级门槛（元）"
                        aria-invalid={error?.field === "renew"}
                        data-level-field="renew"
                        className="tabular"
                        onChange={(event) =>
                          updateLevel(index, { renewYuan: event.target.value })
                        }
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block min-w-0 space-y-1 text-caption text-muted-foreground">
                      <span>服务折扣</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={1}
                        step={0.01}
                        disabled={pending}
                        value={level.serviceDiscount}
                        aria-label="服务折扣率"
                        aria-invalid={error?.field === "service"}
                        data-level-field="service"
                        className="tabular"
                        onChange={(event) =>
                          updateLevel(index, { serviceDiscount: event.target.value })
                        }
                      />
                    </label>
                    <label className="block min-w-0 space-y-1 text-caption text-muted-foreground">
                      <span>商品折扣</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={1}
                        step={0.01}
                        disabled={pending}
                        value={level.productDiscount}
                        aria-label="商品折扣率"
                        aria-invalid={error?.field === "product"}
                        data-level-field="product"
                        className="tabular"
                        onChange={(event) =>
                          updateLevel(index, { productDiscount: event.target.value })
                        }
                      />
                    </label>
                    <label className="block min-w-0 space-y-1 text-caption text-muted-foreground">
                      <span>寄养折扣</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={1}
                        step={0.01}
                        disabled={pending}
                        value={level.boardingDiscount}
                        aria-label="寄养折扣率"
                        aria-invalid={error?.field === "boarding"}
                        data-level-field="boarding"
                        className="tabular"
                        onChange={(event) =>
                          updateLevel(index, { boardingDiscount: event.target.value })
                        }
                      />
                    </label>
                  </div>
                  {error ? (
                    <p className="text-caption text-destructive">{error.message}</p>
                  ) : null}
                </div>
              </div>
            );
          }
          return (
            <div
              key={level.key}
              id={`level-card-${level.key}`}
              className="rounded-lg border border-border/60 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center">
                  {renderPreview(level)}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="md" iconOnly
                    title="编辑该等级"
                    aria-label="编辑该等级"
                    onClick={() => startEdit(level)}
                    disabled={pending || activeEditingKey !== null}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  {!isBase ? (
                    <Button
                          danger
                      type="button"
                      variant="outline"
                      size="md" iconOnly
                      title="删除该等级"
                      aria-label="删除该等级"
                      onClick={() => onRequestDelete(level)}
                      disabled={pending || activeEditingKey !== null}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">
                <span className="whitespace-nowrap">充值 {formatYuanText(level.rechargeYuan)}</span>
                <span className="whitespace-nowrap">保级 {formatYuanText(level.renewYuan)}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5 text-caption">
                <span className="whitespace-nowrap rounded bg-secondary px-1.5 py-0.5">
                  服务 {formatDiscount(level.serviceDiscount)}
                </span>
                <span className="whitespace-nowrap rounded bg-secondary px-1.5 py-0.5">
                  商品 {formatDiscount(level.productDiscount)}
                </span>
                <span className="whitespace-nowrap rounded bg-secondary px-1.5 py-0.5">
                  寄养 {formatDiscount(level.boardingDiscount)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-caption text-muted-foreground">
        共 {levels.length} 个等级
        {levels.length > 10 ? "，可在列表内滚动查看" : ""}
      </p>

      {footer ? (
        <div className="-mx-6 -mb-6 mt-4 border-t border-border/60 px-6 py-3">{footer}</div>
      ) : null}
    </div>
  );
});
