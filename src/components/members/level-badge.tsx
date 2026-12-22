"use client";

import { cn } from "@/lib/utils";

/**
 * 等级铭牌 v2（深漆金属铭牌）。
 *
 * 设计依据：docs/plans/会员中心UI落地spec.md §1。
 * - 等级差异只走「贵金属品种（family）+ 工艺层数（craft）」，绝不把低等级做浅/做淡/做小；
 * - 组件**只消费** family / craft / mix，不得自行查配置或重算（派生唯一实现在 @/lib/member-level-visual）；
 * - 颜色通过内联 CSS 变量注入，类名写在 globals.css 的静态类里（Tailwind v4 编译期扫描不到动态类名）。
 */

export type LevelBadgeVariant = "card" | "table" | "full";

/** 工艺层 → globals.css 静态类（1..5） */
const CRAFT_CLASSES = [
  "lv-craft-1",
  "lv-craft-2",
  "lv-craft-3",
  "lv-craft-4",
  "lv-craft-5",
] as const;

/** 五个金属族的实心几何徽记（14×14，菱形 / 八边形 / 四芒星 / 花窗星 / 切面六角钻） */
const MARK_SHAPES = [
  // 1 古铜：菱形
  <path key="f1" d="M7 0.8 L13.2 7 L7 13.2 L0.8 7 Z" />,
  // 2 纯银：八边形
  <path key="f2" d="M4.1 1 L9.9 1 L13 4.1 L13 9.9 L9.9 13 L4.1 13 L1 9.9 L1 4.1 Z" />,
  // 3 香槟金：四芒星
  <path key="f3" d="M7 0.4 L8.6 5.4 L13.6 7 L8.6 8.6 L7 13.6 L5.4 8.6 L0.4 7 L5.4 5.4 Z" />,
  // 4 玫瑰金：花窗星
  <path
    key="f4"
    d="M7 0.5 L8.15 3.7 L11.1 2.9 L10.3 5.85 L13.5 7 L10.3 8.15 L11.1 11.1 L8.15 10.3 L7 13.5 L5.85 10.3 L2.9 11.1 L3.7 8.15 L0.5 7 L3.7 5.85 L2.9 2.9 L5.85 3.7 Z"
  />,
  // 5 曜钻：切面六角钻
  <path key="f5" d="M7 0.6 L12.4 4.4 L10.2 13.4 L3.8 13.4 L1.6 4.4 Z" />,
] as const;

/** 曜钻的切面刻线（漆面色，等于把金属面切开） */
const MARK_FACETS = (
  <path
    key="facet"
    className="lv-mark-facet"
    strokeWidth={0.9}
    d="M1.6 4.4 H12.4 M7 0.6 V13.4 M7 4.4 L3.8 13.4 M7 4.4 L10.2 13.4"
  />
);

function clampFamily(family: number): number {
  if (!Number.isFinite(family)) return 1;
  return Math.min(5, Math.max(1, Math.round(family)));
}

function clampMix(mix: number): number {
  if (!Number.isFinite(mix)) return 0;
  return Math.min(1, Math.max(0, mix));
}

/** 族内 token 的取值：mix>0 时在相邻两族之间做 oklch 插值 */
function familyVar(family: number, token: string): string {
  return `var(--lv-${family}-${token})`;
}

function blendedVar(family: number, token: string, mix: number): string {
  const pct = Math.round(mix * 100);
  if (pct <= 0 || family >= 5) return familyVar(family, token);
  return `color-mix(in oklch, ${familyVar(family, token)} ${pct}%, ${familyVar(family + 1, token)})`;
}

/** 铭牌内的双线内衬色：族 2 用 --lv-2-side（78% 才能满足非文本 UI ≥3:1），其余族用金属 45% */
function linerVar(family: number, frame: string): string {
  return family === 2 ? "var(--lv-2-side)" : `color-mix(in srgb, ${frame} 45%, transparent)`;
}

/** 铭牌内联样式：颜色一律走 CSS 变量，不动态拼 Tailwind 类名 */
function plaqueStyle(family: number, mix: number): React.CSSProperties {
  const frame = blendedVar(family, "frame", mix);
  return {
    "--lv-lacquer": blendedVar(family, "lacquer", mix),
    "--lv-frame": frame,
    "--lv-text": blendedVar(family, "text", mix),
    "--lv-hi": blendedVar(family, "hi", mix),
    "--lv-liner": linerVar(family, frame),
    "--lv-groove": `color-mix(in srgb, ${blendedVar(family, "text", mix)} 26%, transparent)`,
  } as React.CSSProperties;
}

/**
 * 等级铭牌：深漆金属底 + 1px 金属外框 + 实心几何徽记 + 铭文。
 * 卡片 / 表格 / 详情抽屉共用，仅宽度上限与序数显示不同。
 */
export function LevelBadge({
  level,
  label,
  family,
  craft,
  mix = 0,
  total = 1,
  rank = 0,
  variant = "card",
  className,
}: {
  /** 等级 key（保留旧调用兼容；仅作为 data 属性，不参与视觉派生） */
  level: string;
  /** 等级名（门店配置） */
  label: string;
  /** 金属族 1..5（必填） */
  family: number;
  /** 工艺层 1..5（必填） */
  craft: number;
  /** 族间插值 0..1（默认 0） */
  mix?: number;
  /** 等级总数；>5 时显示 n/N 序数 */
  total?: number;
  /** 等级序号（0-based），用于 n/N 序数 */
  rank?: number;
  variant?: LevelBadgeVariant;
  className?: string;
}) {
  const fam = clampFamily(family);
  const lay = Math.min(5, Math.max(1, Math.round(craft)));
  const m = clampMix(mix);
  const showOrdinal = total > 5;
  const maxWidth =
    variant === "full"
      ? "max-w-none"
      : variant === "table"
        ? showOrdinal
          ? "max-w-[184px]"
          : "max-w-[104px]"
        : showOrdinal
          ? "max-w-[160px]"
          : "max-w-[104px]";

  return (
    <span
      className={cn(
        "lv-plaque",
        CRAFT_CLASSES[lay - 1],
        "inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5",
        "shrink-0 min-w-0 text-[13px] font-semibold leading-4 tracking-[0.08em]",
        maxWidth,
        className
      )}
      style={plaqueStyle(fam, m)}
      title={label}
      data-level={level}
    >
      <svg
        className="lv-mark h-3.5 w-3.5 shrink-0"
        viewBox="0 0 14 14"
        aria-hidden="true"
        focusable="false"
      >
        {MARK_SHAPES[fam - 1]}
        {fam === 5 ? MARK_FACETS : null}
      </svg>
      <span className="min-w-0 truncate whitespace-nowrap">{label}</span>
      {showOrdinal ? (
        <>
          <span className="lv-divider w-px shrink-0 self-stretch" aria-hidden="true" />
          <span
            className="min-w-[38px] shrink-0 self-center text-center text-[12px] font-medium leading-4 tabular-nums"
            aria-hidden="true"
          >
            {rank + 1}/{total}
          </span>
          <span className="sr-only">
            完整等级：{label}，第 {rank + 1} 级，共 {total} 级
          </span>
        </>
      ) : null}
    </span>
  );
}

/** 等级色条：卡片顶部通栏（满铺该族金属色，低等级不短一截） */
export function LevelBar({
  family,
  mix = 0,
  className,
}: {
  family: number;
  mix?: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn("absolute inset-x-0 top-0 h-[2px]", className)}
      style={{ backgroundColor: blendedVar(clampFamily(family), "frame", clampMix(mix)) }}
    />
  );
}

/** 等级竖条：表格行会员名左侧（满高该族金属色） */
export function LevelDot({
  family,
  mix = 0,
  className,
}: {
  family: number;
  mix?: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn("h-7 w-[3px] shrink-0 rounded-full", className)}
      style={{ backgroundColor: blendedVar(clampFamily(family), "frame", clampMix(mix)) }}
    />
  );
}
