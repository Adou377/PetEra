"use client";

import { cn } from "@/lib/utils";

/**
 * 等级铭牌 v3（暖金单轴 · 五档铭牌）。
 *
 * 设计依据：output/member-badge-ref/proposal-final.html。
 * - 五档几何、24px 高、12px / 500 字重 / 0.12em 字距全部锁死；
 * - 等级差异只走「暖金单轴金属色 + 印记形态 craft 1..5」，删掉几何徽记与 n/N 序数；
 * - 组件**只消费** family / craft / mix，不得自行查配置或重算（派生唯一实现在 @/lib/member-level-visual）；
 * - 颜色通过内联 CSS 变量注入，类名写在 globals.css 的静态类里（Tailwind v4 扫描不到动态类名）。
 */

export type LevelBadgeVariant = "card" | "table" | "full";

/** 印记形态 → globals.css 静态类（1..5） */
const CRAFT_CLASSES = [
  "lv-craft-1",
  "lv-craft-2",
  "lv-craft-3",
  "lv-craft-4",
  "lv-craft-5",
] as const;

function clampFamily(family: number): number {
  if (!Number.isFinite(family)) return 1;
  return Math.min(5, Math.max(1, Math.round(family)));
}

function clampMix(mix: number): number {
  if (!Number.isFinite(mix)) return 0;
  return Math.min(1, Math.max(0, mix));
}

/** 族内 token 的取值：mix>0 时在相邻两族之间做 oklch 插值（>5 档连续过渡） */
function blendedVar(family: number, token: string, mix: number): string {
  const pct = Math.round(mix * 100);
  if (pct <= 0 || family >= 5) return `var(--lv-${family}-${token})`;
  return `color-mix(in oklch, var(--lv-${family}-${token}) ${pct}%, var(--lv-${family + 1}-${token}))`;
}

/** 铭牌内联样式：颜色一律走 CSS 变量，不动态拼 Tailwind 类名 */
function plaqueStyle(family: number, mix: number): React.CSSProperties {
  const frame = blendedVar(family, "frame", mix);
  return {
    "--lv-lacquer": blendedVar(family, "lacquer", mix),
    "--lv-frame": frame,
    "--lv-text": blendedVar(family, "text", mix),
    "--lv-hi": blendedVar(family, "hi", mix),
    "--lv-liner": `color-mix(in srgb, ${frame} 60%, transparent)`,
    "--lv-line": frame,
  } as React.CSSProperties;
}

/** 会员卡面内联样式（与铭牌共用同一族金属色与插值） */
export function levelCardStyle(family: number, mix = 0): React.CSSProperties {
  const frame = blendedVar(clampFamily(family), "frame", clampMix(mix));
  return {
    "--lv-frame": frame,
    "--lv-liner": `color-mix(in srgb, ${frame} 58%, transparent)`,
    "--lv-line": frame,
  } as React.CSSProperties;
}

/** 等级铭牌：1px 金属细框 + 深漆底 + 印记 + 铭文，无徽记、无数字 */
export function LevelBadge({
  level,
  label,
  family,
  craft,
  mix = 0,
  variant = "card",
  className,
}: {
  /** 等级 key（保留旧调用兼容；仅作为 data 属性，不参与视觉派生） */
  level: string;
  /** 等级名（门店配置） */
  label: string;
  /** 金属族 1..5（必填） */
  family: number;
  /** 印记形态 1..5（必填） */
  craft: number;
  /** 族间插值 0..1（默认 0） */
  mix?: number;
  variant?: LevelBadgeVariant;
  className?: string;
}) {
  const fam = clampFamily(family);
  const lay = Math.min(5, Math.max(1, Math.round(craft)));
  const m = clampMix(mix);
  const maxWidth = variant === "full" ? "max-w-none" : "max-w-[104px]";

  return (
    <span
      className={cn(
        "lv-plaque",
        CRAFT_CLASSES[lay - 1],
        "inline-flex h-6 items-center rounded-[4px] px-2.5",
        "shrink-0 min-w-0 text-[12px] font-medium leading-4 tracking-[0.12em]",
        maxWidth,
        className
      )}
      style={plaqueStyle(fam, m)}
      title={label}
      data-level={level}
    >
      <span className="min-w-0 truncate whitespace-nowrap">{label}</span>
    </span>
  );
}

/** 等级色条：卡片顶部通栏（满铺该族金属色） */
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
