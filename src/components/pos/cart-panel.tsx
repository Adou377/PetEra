"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  User,
  UserRound,
  Plus,
  Minus,
  X,
  Package,
  BadgePercent,
  Check,
  ChevronDown,
  PencilLine,
  Home as HomeIcon,
  type LucideIcon,
} from "lucide-react";
import { Popover } from "@base-ui/react/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Collapse } from "@/components/ui/collapse";
import { SelectField } from "@/components/ui/select-field";
import { SearchSelect } from "@/components/ui/search-select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { usePosCart, lineBaseUnitCents, lineFinalUnitCents } from "@/stores/pos-cart";
import type { BoardingDraft } from "@/stores/pos-cart";
import { formatCents } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  searchMembers,
  getMemberPackages,
  listPosStaff,
  listMemberCheckedInBoardings,
} from "@/app/(app)/pos/actions";
import type {
  PosMember,
  PosPackage,
  PosStaff,
  MemberCheckedInBoarding,
} from "@/app/(app)/pos/actions";
import { CheckOutDialog } from "@/components/boarding/check-out-dialog";

const KIND_LABEL: Record<string, string> = {
  SERVICE: "服务",
  PRODUCT: "商品",
  BOARDING_FEE: "寄养",
  PACKAGE_REDEMPTION: "核销",
  PACKAGE: "套餐",
};

// 销售员选择中「老板」的哨兵值（实际入车存 null，表示不关联员工）
const BOSS_STAFF_VALUE = "__boss__";

export function CartPanel() {
  const {
    items,
    member,
    increment,
    decrement,
    removeItem,
    setLineManualDiscount,
    setLineOriginalPrice,
    setLineFinalPrice,
    setLineStaff,
  } = usePosCart();
  const pendingOrderNo = usePosCart((s) => s.pendingOrderNo);
  const clearPendingOrder = usePosCart((s) => s.clearPendingOrder);
  const boardingDrafts = usePosCart((s) => s.boardingDrafts);
  const removeBoardingDraft = usePosCart((s) => s.removeBoardingDraft);
  // 服务项销售员候选（员工名册；空值 = 老板）
  const [staff, setStaff] = useState<PosStaff[]>([]);
  // 取消载入待结算单的二次确认
  const [unloadOpen, setUnloadOpen] = useState(false);

  useEffect(() => {
    listPosStaff()
      .then(setStaff)
      .catch(() => setStaff([]));
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex shrink-0 items-center justify-between">
        <h2 className="text-title">已选清单</h2>
        <span className="text-caption text-muted-foreground">
          {items.length} 项
        </span>
      </div>

      {pendingOrderNo && (
        <div className="mb-2 flex shrink-0 items-center justify-between rounded-lg bg-warning/10 px-3 py-2 text-caption text-warning">
          <span>
            载入待结算订单 <span className="tabular font-medium">{pendingOrderNo}</span>
          </span>
          <button
            onClick={() => setUnloadOpen(true)}
            className="text-warning/70 hover:text-warning"
            title="取消载入"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <MemberPicker />

      <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pb-2">
        {items.length === 0 ? (
          <EmptyCart />
        ) : (
          items.map((item) => {
            const baseUnitCents = lineBaseUnitCents(item);
            const finalUnitCents = lineFinalUnitCents(item);
            const hasFinalPrice = item.finalPriceCents != null;
            const canEditDiscount =
              item.kind === "SERVICE" || item.kind === "PRODUCT";
            const canEditPrice = canEditDiscount;
            const isBoardingRow = item.kind === "BOARDING_FEE";
            const isDraftBoarding =
              isBoardingRow && boardingDrafts.some((d) => d.boardingId === item.refId);
            return (
            <div
              key={item.lineId}
              className="rounded-xl border border-border/60 bg-card p-3 shadow-card"
            >
              {/* 名称独占首行，避免与标签、操作按钮争抢宽度导致省略 */}
              <div className="break-words text-body font-medium leading-snug">
                {item.name}
              </div>

              {/* 辅助信息：类型、价格、规格与改价/折扣标记，空间不足自动换行 */}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <span className="shrink-0 whitespace-nowrap rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  {KIND_LABEL[item.kind]}
                </span>
                {isDraftBoarding && (
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary-ink">
                    待离店
                  </span>
                )}
                <span className="tabular inline-flex items-baseline gap-1">
                  {finalUnitCents !== baseUnitCents && (
                    <span className="text-caption text-muted-foreground line-through">
                      ¥{formatCents(baseUnitCents)}
                    </span>
                  )}
                  <span
                    className={
                      finalUnitCents !== baseUnitCents
                        ? "text-body font-semibold text-primary-ink"
                        : "text-body font-semibold text-foreground"
                    }
                  >
                    ¥{formatCents(finalUnitCents)}
                  </span>
                </span>
                {item.skuName && (
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {item.skuName}
                  </span>
                )}
                {item.customUnitPriceCents != null && (
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-warning/15 px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                    改原价
                  </span>
                )}
                {hasFinalPrice && (
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary-ink">
                    指定价
                  </span>
                )}
                {item.manualDiscount != null && !hasFinalPrice && (
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary-ink">
                    手动 {(item.manualDiscount * 10).toFixed(1).replace(/\.0$/, "")}折
                  </span>
                )}
                {item.kind === "PACKAGE_REDEMPTION" && (
                  <span className="text-[11px] text-muted-foreground">套餐划次</span>
                )}
              </div>

              {/* 底部：销售员 + 操作区；宽度不足时操作区整体换行，不挤压名称 */}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/50 pt-2">
                {item.kind === "SERVICE" && (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <UserRound className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <span className="shrink-0 text-[11px] text-muted-foreground">销售员</span>
                    <SelectField
                      size="sm"
                      className="w-32 text-caption"
                      value={item.staffId ?? BOSS_STAFF_VALUE}
                      placeholder="老板"
                      onValueChange={(v) =>
                        setLineStaff(
                          item.lineId,
                          !v || v === BOSS_STAFF_VALUE ? null : v
                        )
                      }
                      options={[
                        { value: BOSS_STAFF_VALUE, label: "老板" },
                        ...staff.map((s) => ({
                          value: s.id,
                          label: s.position ? `${s.name}（${s.position}）` : s.name,
                        })),
                      ]}
                    />
                  </div>
                )}

                <div className="ml-auto flex shrink-0 items-center gap-1">
                  {isBoardingRow ? (
                    isDraftBoarding ? (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="text-destructive"
                        title="移除草稿（不会执行离店）"
                        onClick={() => removeBoardingDraft(item.refId)}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    ) : (
                      <span className="tabular text-caption text-muted-foreground">× {item.quantity}</span>
                    )
                  ) : (
                    <>
                      {canEditPrice && (
                        <LinePriceButton
                          baseCents={baseUnitCents}
                          standardCents={item.unitPriceCents}
                          finalCents={item.finalPriceCents ?? null}
                          onSetOriginal={(c) => setLineOriginalPrice(item.lineId, c)}
                          onSetFinal={(c) => setLineFinalPrice(item.lineId, c)}
                        />
                      )}
                      {canEditDiscount && !hasFinalPrice && (
                        <LineDiscountButton
                          rate={item.manualDiscount ?? null}
                          onApply={(r) => setLineManualDiscount(item.lineId, r)}
                        />
                      )}
                      <Button
                        variant="outline"
                        size="icon-xs"
                        onClick={() => decrement(item.lineId)}
                      >
                        <Minus className="h-3 w-3" />
                      </Button>
                      <span className="tabular w-6 text-center text-body">
                        {item.quantity}
                      </span>
                      <Button
                        variant="outline"
                        size="icon-xs"
                        onClick={() => increment(item.lineId)}
                        disabled={
                          item.stock != null && item.quantity >= item.stock
                        }
                      >
                        <Plus className="h-3 w-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="text-destructive"
                        onClick={() => removeItem(item.lineId)}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
            );
          })
        )}
      </div>

      {/* 辅助模块：在住寄养在上、套餐核销在下，两者均可折叠收起 */}
      <MemberBoardings />

      {member && (
        <PackageRedeem key={member.id} memberId={member.id} />
      )}

      {/* 取消载入：清空当前清单 */}
      <ConfirmDialog
        open={unloadOpen}
        onOpenChange={(open) => setUnloadOpen(open)}
        title="取消载入待结算单？"
        description="当前收银台清单会被清空，待结算单仍保留在待结算列表。"
        confirmLabel="取消载入"
        tone="destructive"
        onConfirm={() => {
          clearPendingOrder();
          setUnloadOpen(false);
        }}
      />
    </div>
  );
}

function EmptyCart() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-12">
      <div className="text-3xl">🧾</div>
      <p className="mt-2 text-caption text-muted-foreground">
        从右侧添加服务或商品开始开单
      </p>
    </div>
  );
}

// 展开状态持久化到 localStorage：记录「已展开」的模块，默认全部收起
const EXPANDED_STORAGE_KEY = "petera.pos.cart.expanded";

function parseExpanded(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(list)
      ? list.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

// getSnapshot 返回原始字符串，保证多次渲染拿到相同引用
function getExpandedSnapshot(): string {
  try {
    return localStorage.getItem(EXPANDED_STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

const expandedListeners = new Set<() => void>();

function subscribeExpanded(listener: () => void) {
  expandedListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    expandedListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function setCartExpanded(key: string, expanded: boolean) {
  const set = new Set(parseExpanded(getExpandedSnapshot()));
  if (expanded) set.add(key);
  else set.delete(key);
  try {
    localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    /* ignore */
  }
  expandedListeners.forEach((notify) => notify());
}

// 读取某模块是否已展开（默认收起）
function useCartExpanded(key: string) {
  const snapshot = useSyncExternalStore(
    subscribeExpanded,
    getExpandedSnapshot,
    () => "[]"
  );
  return parseExpanded(snapshot).includes(key);
}

// 可折叠模块卡片：标题行点击展开/收起，箭头指示状态；
// 内容常驻 DOM，由 Collapse 用 grid 行高过渡，避免收起时布局跳动
function CollapsibleCard({
  icon: Icon,
  title,
  count,
  className,
  expanded,
  onToggle,
  children,
}: {
  icon: LucideIcon;
  title: string;
  count?: number;
  className?: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const collapsed = !expanded;
  return (
    <div
      className={cn(
        "shrink-0 rounded-xl border border-border/60 bg-card p-3 shadow-card",
        className
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        title={collapsed ? `展开${title}` : `收起${title}`}
        className="flex w-full items-center gap-1.5 text-left text-label text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="flex-1 truncate">{title}</span>
        {count != null && count > 0 && (
          <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {count}
          </span>
        )}
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-transform duration-200",
            collapsed ? "-rotate-90" : "rotate-0"
          )}
        />
      </button>
      <Collapse open={expanded}>
        <div className="mt-2">{children}</div>
      </Collapse>
    </div>
  );
}

// 单行手动折扣：点击折扣图标后在按钮下方弹出浮层（空间不足自动向上翻），
// 不改变行高；清除后回退到会员折扣/原价
function LineDiscountButton({
  rate,
  onApply,
}: {
  rate: number | null;
  onApply: (rate: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();

  const toText = (r: number) => (r * 10).toFixed(1).replace(/\.0$/, "");

  // 打开时聚焦并全选，便于直接覆盖输入（初始值在 onOpenChange 中同步）
  useEffect(() => {
    if (!open) return;
    const input = inputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [open]);

  const applyZhe = (zheText: string) => {
    const zhe = Number(zheText);
    if (!(zhe > 0 && zhe <= 10)) {
      setError("请输入 0–10 之间的折扣，如 8.5");
      return;
    }
    // 保留 3 位小数（如 8.88 折 → 0.888）
    onApply(Math.round((zhe / 10) * 1000) / 1000);
    setOpen(false);
  };

  const submit = () => {
    const raw = text.trim();
    // 未填写折扣即确认：已设置时视为取消，回退到会员折扣/原价；未设置时仅关闭
    if (!raw) {
      if (rate != null) onApply(null);
      setOpen(false);
      return;
    }
    applyZhe(raw);
  };

  const clear = () => {
    // 仅在实际存在手动折扣时才清除，避免无谓地清空已分配支付
    if (rate != null) onApply(null);
    setOpen(false);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          // 预填当前折扣（无则清空），并清掉上一次的校验提示
          setText(rate != null ? toText(rate) : "");
        }
        setError("");
      }}
    >
      <Popover.Trigger
        render={
          <Button
            variant={rate != null ? "default" : "outline"}
            size="icon-xs"
            title={
              rate != null ? `手动 ${toText(rate)} 折，点击修改或取消` : "手动折扣"
            }
          />
        }
      >
        <BadgePercent className="h-3 w-3" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="z-[80]"
        >
          <Popover.Popup className="w-[260px] max-w-[calc(100vw-16px)] rounded-xl border border-border/60 bg-card p-3 shadow-popover outline-none">
            <div className="flex items-center justify-between gap-2">
              <Popover.Title className="text-caption font-medium">
                手动折扣
              </Popover.Title>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {rate != null ? `当前 ${toText(rate)} 折` : "未设置"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {rate != null
                ? "可修改或清除；清除后回到会员折扣或原价"
                : "设置后覆盖会员折扣，确认时生效"}
            </p>

            <div className="mt-2 flex items-center gap-1.5">
              {["9.5", "9", "8.5"].map((zhe) => (
                <button
                  key={zhe}
                  type="button"
                  onClick={() => applyZhe(zhe)}
                  className="flex-1 rounded-md border border-border/70 px-1.5 py-1 text-[11px] hover:border-primary/50 hover:bg-primary-soft"
                >
                  {zhe} 折
                </button>
              ))}
            </div>

            <div className="mt-2 flex items-center gap-1.5">
              <Input
                ref={inputRef}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  if (error) setError("");
                }}
                onKeyDown={(e) => {
                  // Enter 确认；Esc 关闭由浮层接管，不应用当前输入
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submit();
                  }
                }}
                inputMode="decimal"
                placeholder="输入折扣，如 8.5"
                aria-label="手动折扣（折）"
                aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined}
                className="tabular h-8 min-w-0 flex-1 text-center text-caption"
              />
              <Button size="sm" onClick={submit}>
                <Check className="h-3.5 w-3.5" />
                确定
              </Button>
            </div>

            {error && (
              <p id={errorId} role="alert" className="mt-1 text-[11px] text-destructive">
                {error}
              </p>
            )}

            <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-2">
              <span className="text-[11px] text-muted-foreground">
                清除后金额回到会员折扣/原价
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={clear}
              >
                清除
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

// 金额输入清洗：仅保留数字与至多一个小数点，小数最多两位（元）
function sanitizeMoneyInput(value: string): string {
  const digits = value.replace(/[^\d.]/g, "");
  const [rawInt = "", ...rest] = digits.split(".");
  const intPart = rawInt.replace(/^0+(?=\d)/, "");
  if (rest.length === 0) return intPart;
  return `${intPart}.${rest.join("").slice(0, 2)}`;
}

function parseYuanToCents(value: string): number | null {
  const cleaned = sanitizeMoneyInput(value).trim();
  if (!cleaned) return null;
  const yuan = Number(cleaned);
  if (!Number.isFinite(yuan) || yuan < 0) return null;
  return Math.round(yuan * 100);
}

// 单行改价：可当次修改原价，或直接指定最终单价（折后价，不再参与折扣）
function LinePriceButton({
  baseCents,
  standardCents,
  finalCents,
  onSetOriginal,
  onSetFinal,
}: {
  baseCents: number;
  standardCents: number;
  finalCents: number | null;
  onSetOriginal: (cents: number | null) => void;
  onSetFinal: (cents: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [originalText, setOriginalText] = useState("");
  const [finalText, setFinalText] = useState("");
  const [error, setError] = useState("");
  const originalInputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const edited = baseCents !== standardCents || finalCents != null;

  useEffect(() => {
    if (!open) return;
    const input = originalInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [open]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setOriginalText(formatCents(baseCents));
      setFinalText(finalCents != null ? formatCents(finalCents) : "");
      setError("");
    }
  };

  const applyOriginal = () => {
    const cents = parseYuanToCents(originalText);
    if (cents == null) {
      setError("请输入有效的原价金额");
      return;
    }
    setError("");
    onSetOriginal(cents === standardCents ? null : cents);
  };

  const applyFinal = () => {
    const cents = parseYuanToCents(finalText);
    if (cents == null) {
      setError("请输入有效的最终价金额");
      return;
    }
    setError("");
    onSetFinal(cents);
  };

  const reset = () => {
    onSetOriginal(null);
    onSetFinal(null);
    setError("");
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        render={
          <Button
            variant={edited ? "default" : "outline"}
            size="icon-xs"
            title={edited ? "已改价，点击修改或恢复" : "改价"}
          />
        }
      >
        <PencilLine className="h-3 w-3" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="z-[80]"
        >
          <Popover.Popup className="w-[280px] max-w-[calc(100vw-16px)] rounded-xl border border-border/60 bg-card p-3 shadow-popover outline-none">
            <div className="flex items-center justify-between gap-2">
              <Popover.Title className="text-caption font-medium">
                改价
              </Popover.Title>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                标准价 ¥{formatCents(standardCents)}
              </span>
            </div>

            <div className="mt-2 space-y-1.5">
              <div className="text-[11px] text-muted-foreground">
                修改原价（仅本次开单生效，折扣按新原价计算）
              </div>
              <div className="flex items-center gap-1.5">
                <Input
                  ref={originalInputRef}
                  value={originalText}
                  onChange={(e) => {
                    setOriginalText(e.target.value);
                    if (error) setError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyOriginal();
                    }
                  }}
                  inputMode="decimal"
                  placeholder="原价（元）"
                  aria-label="修改原价（元）"
                  aria-invalid={!!error}
                  aria-describedby={error ? errorId : undefined}
                  className="tabular h-8 min-w-0 flex-1 text-center text-caption"
                />
                <Button size="sm" onClick={applyOriginal}>
                  <Check className="h-3.5 w-3.5" />
                  确定
                </Button>
              </div>
            </div>

            <div className="mt-3 space-y-1.5 border-t border-border/60 pt-2">
              <div className="text-[11px] text-muted-foreground">
                直接指定最终价（单位折后价，设置后不再参与折扣）
              </div>
              <div className="flex items-center gap-1.5">
                <Input
                  value={finalText}
                  onChange={(e) => {
                    setFinalText(e.target.value);
                    if (error) setError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyFinal();
                    }
                  }}
                  inputMode="decimal"
                  placeholder="最终价（元）"
                  aria-label="直接指定最终价（元）"
                  aria-invalid={!!error}
                  aria-describedby={error ? errorId : undefined}
                  className="tabular h-8 min-w-0 flex-1 text-center text-caption"
                />
                <Button size="sm" onClick={applyFinal}>
                  <Check className="h-3.5 w-3.5" />
                  确定
                </Button>
              </div>
            </div>

            {error && (
              <p id={errorId} role="alert" className="mt-1 text-[11px] text-destructive">
                {error}
              </p>
            )}

            <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-2">
              <span className="text-[11px] text-muted-foreground">
                {finalCents != null
                  ? `最终价 ¥${formatCents(finalCents)}`
                  : `当前原价 ¥${formatCents(baseCents)}`}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={reset}
                disabled={!edited}
              >
                恢复标准价
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function MemberPicker() {
  const member = usePosCart((s) => s.member);
  const resetForMemberChange = usePosCart((s) => s.resetForMemberChange);
  const boardingDrafts = usePosCart((s) => s.boardingDrafts);
  const pendingOrderId = usePosCart((s) => s.pendingOrderId);
  const items = usePosCart((s) => s.items);
  // 待确认的会员变动（null 表示清空会员）
  const [pendingChange, setPendingChange] = useState<{
    member: PosMember | null;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // 会员变动：清空收银台已有信息（清单行、支付分配、抹零、寄养待离店草稿、已载入待结算单）
  const handleChange = (m: PosMember | null) => {
    const nextId = m?.id ?? null;
    const curId = member?.id ?? null;
    if (nextId === curId) return;
    // 已有内容时先确认，避免误清正在开的单
    if (items.length > 0 || boardingDrafts.length > 0 || pendingOrderId) {
      setPendingChange({ member: m });
      setConfirmOpen(true);
      return;
    }
    resetForMemberChange(m);
  };

  const confirmChange = () => {
    if (pendingChange) resetForMemberChange(pendingChange.member);
    setConfirmOpen(false);
    setPendingChange(null);
  };

  const cancelChange = () => {
    setConfirmOpen(false);
    setPendingChange(null);
  };

  return (
    <>
      <SearchSelect<PosMember>
        value={member}
        onValueChange={handleChange}
        search={searchMembers}
        getKey={(m) => m.id}
        placeholder="姓名/宠物名/手机号（可散客开单）"
        emptyText="没有匹配的会员"
        className="shrink-0 rounded-xl border border-border/60 bg-card p-3 shadow-card"
        selectedClassName="shrink-0 rounded-xl border border-border/60 bg-card p-3 shadow-card"
        contentClassName="max-h-52"
        renderOption={(m) => (
          <div className="flex w-full items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-body">{m.name}</div>
              <div className="truncate text-caption text-muted-foreground">
                {m.phone}
              </div>
              {m.petNames.length > 0 && (
                <div className="truncate text-caption text-muted-foreground">
                  宠物：{m.petNames.join("、")}
                </div>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <Badge
                variant="secondary"
                className="rounded-md px-2 py-0.5 text-[11px]"
              >
                {m.levelLabel}
              </Badge>
              {m.benefitStatus !== "ACTIVE" && (
                <span className="text-caption text-warning">无折扣</span>
              )}
              <span className="tabular text-caption text-muted-foreground">
                余额 ¥{m.balance.toFixed(2)}
              </span>
            </div>
          </div>
        )}
        renderValue={(m) => (
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-soft text-primary-ink">
              <User className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-body font-semibold">
                  {m.name}
                </span>
                <Badge
                  variant="secondary"
                  className="rounded-md px-2 py-0.5 text-[11px]"
                >
                  {m.levelLabel}
                </Badge>
              </div>
              <div className="text-caption text-muted-foreground">
                {m.phone} · 余额 ¥{m.balance.toFixed(2)}
                {m.giftBalance > 0 && ` · 赠送 ¥${m.giftBalance.toFixed(2)}`}
              </div>
              {m.benefitStatus !== "ACTIVE" && m.benefitReason && (
                <div className="mt-1 text-caption text-warning">
                  {m.benefitReason}
                </div>
              )}
            </div>
          </div>
        )}
      />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(v) => {
          if (!v) cancelChange();
        }}
        title="清空收银台"
        description="会员信息变动后，当前收银台信息将会清空。"
        tone="destructive"
        confirmLabel="确认清空"
        onConfirm={confirmChange}
      />
    </>
  );
}

// 在住寄养：会员名下 CHECKED_IN 的寄养，可加入收银台草稿（不写库，结算收银才正式离店）
function MemberBoardings() {
  const member = usePosCart((s) => s.member);
  const boardingDrafts = usePosCart((s) => s.boardingDrafts);
  const addBoardingDraft = usePosCart((s) => s.addBoardingDraft);
  const [fetched, setFetched] = useState<{
    memberId: string;
    list: MemberCheckedInBoarding[];
  } | null>(null);
  const [dialogId, setDialogId] = useState<string | null>(null);
  const expanded = useCartExpanded("boarding");

  useEffect(() => {
    const memberId = member?.id;
    if (!memberId) return;
    let cancelled = false;
    listMemberCheckedInBoardings(memberId)
      .then((r) => {
        if (!cancelled) setFetched({ memberId, list: r });
      })
      .catch(() => {
        if (!cancelled) setFetched({ memberId, list: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [member?.id]);

  const list = member && fetched?.memberId === member.id ? fetched.list : null;
  if (!member || !list || list.length === 0) return null;
  const addedIds = new Set(boardingDrafts.map((d) => d.boardingId));

  return (
    <CollapsibleCard
      icon={HomeIcon}
      title="在住寄养"
      count={list.length}
      className="mt-3"
      expanded={expanded}
      onToggle={() => setCartExpanded("boarding", !expanded)}
    >
      <div className="max-h-40 space-y-1.5 overflow-y-auto">
        {list.map((b) => {
          const added = addedIds.has(b.boardingId);
          return (
            <div key={b.boardingId} className="rounded-lg bg-secondary/60 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-body font-medium">{b.petName}</span>
                    <span className="shrink-0 rounded bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {b.cageCode} 笼
                    </span>
                  </div>
                  <div className="mt-0.5 text-caption text-muted-foreground">
                    入住 {formatDateTime(b.checkInAt)} · 预计 {formatDateTime(b.expectedCheckOutAt)}
                  </div>
                  <div className="text-caption text-muted-foreground">
                    日费 ¥{(b.dailyRateCents / 100).toFixed(2)} · 押金 ¥{(b.depositCents / 100).toFixed(2)}
                  </div>
                </div>
                {added ? (
                  <span className="shrink-0 rounded-md bg-primary-soft px-2 py-1 text-[11px] font-medium text-primary-ink">
                    已加入清单
                  </span>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setDialogId(b.boardingId)}>
                    离店
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {dialogId && (
        <CheckOutDialog
          boarding={{ id: dialogId }}
          open={!!dialogId}
          onOpenChange={(v) => {
            if (!v) setDialogId(null);
          }}
          onDone={() => setDialogId(null)}
          mode="pos"
          onAddDraft={(d: BoardingDraft) => addBoardingDraft(d)}
        />
      )}
    </CollapsibleCard>
  );
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// 套餐核销：会员已购套餐，可划扣次数
function PackageRedeem({ memberId }: { memberId: string }) {
  const addItem = usePosCart((s) => s.addItem);
  const hasRedemptionItem = usePosCart((s) =>
    s.items.some((i) => i.kind === "PACKAGE_REDEMPTION")
  );
  const [packages, setPackages] = useState<PosPackage[] | null>(null);
  const expanded = useCartExpanded("package");

  useEffect(() => {
    getMemberPackages(memberId)
      .then(setPackages)
      .catch(() => setPackages([]));
  }, [memberId]);

  return (
    <CollapsibleCard
      icon={Package}
      title="套餐核销"
      count={packages?.length ?? 0}
      className="mt-2"
      expanded={expanded}
      onToggle={() => setCartExpanded("package", !expanded)}
    >
      <div className="max-h-32 space-y-1.5 overflow-y-auto">
        {packages === null ? (
          <div className="text-caption text-muted-foreground">加载中…</div>
        ) : packages.length === 0 ? (
          <div className="text-caption text-muted-foreground">
            该会员暂无可用套餐
          </div>
        ) : (
          packages.map((pkg) => (
            <div
              key={pkg.id}
              className="rounded-lg bg-secondary/60 p-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-body font-medium">{pkg.name}</span>
                <span className="text-caption text-muted-foreground">
                  {new Date(pkg.expiresAt).toLocaleDateString("zh-CN")} 到期
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {pkg.items.map(
                  (item) =>
                    item.remaining > 0 && (
                      <button
                        key={`${item.kind}:${item.name}`}
                        onClick={() =>
                          addItem({
                            kind: "PACKAGE_REDEMPTION",
                            refId: pkg.id,
                            name: `${pkg.name} · ${item.name}`,
                            unitPriceCents: 0,
                            redeemKind: item.kind,
                            stock: item.remaining,
                          })
                        }
                        className="rounded-md border border-border/70 px-2 py-1 text-caption hover:border-primary/50 hover:bg-primary-soft"
                      >
                        {item.name} 余 {item.remaining}
                      </button>
                    )
                )}
              </div>
            </div>
          ))
        )}
      </div>
      {hasRedemptionItem && (
        <p className="mt-2 text-caption text-muted-foreground">
          核销条目不收费，结算时自动划扣套餐次数
        </p>
      )}
    </CollapsibleCard>
  );
}
