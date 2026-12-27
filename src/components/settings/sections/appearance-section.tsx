"use client";

// 系统设置 · 第 7 子页「外观」。
//
// 与其它 6 个子页刻意不同（见 docs/plans/theme-entry-ux.md §3.1）：
// - 零服务端数据：不包 SettingsDataGate、不调 useSettingsData、永远没有骨架屏；
// - 即时生效即保存：无保存按钮、不接 unsaved-guard（不 useUnsavedGuard / 不 setDirty）；
// - 不用 SettingsSection（max-w-3xl + space-y-5 与两栏 grid 冲突），用 max-w-5xl 裸容器。
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Info,
  Monitor,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { useTheme, flushThemeWrite } from "@/providers/theme-provider";
import {
  THEME_PRESETS,
  chromaToPercent,
  deriveTokens,
  matchPreset,
  oklchToHex,
  percentToChroma,
  type ResolvedMode,
  type ThemeMode,
} from "@/lib/theme/color";

// ============ 静态数据 ============

const MODE_OPTIONS: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
  { value: "system", label: "跟随系统", icon: Monitor },
];

/** 预设色块：模块级算一次（当前模式的派生 primary），避免每次渲染重算 */
const PRESET_SWATCHES: Record<ResolvedMode, Record<string, string>> = {
  light: Object.fromEntries(
    THEME_PRESETS.map((p) => [p.id, deriveTokens(p.hue, p.chroma).light["--primary"]])
  ),
  dark: Object.fromEntries(THEME_PRESETS.map((p) => [p.id, deriveTokens(p.hue, p.chroma).dark["--primary"]])),
};

/** 色相环的 conic 停靠点：固定 L≈0.68 / C≈0.17，只为展示色相（12 档，每 30°） */
const HUE_RING_GRADIENT = `conic-gradient(from 0deg, ${Array.from({ length: 13 }, (_, i) => {
  const deg = i * 30;
  return `${oklchToHex(0.68, 0.17, deg % 360)} ${deg}deg`;
}).join(", ")})`;

/** 挖空内圈：外径 200 → 半径 100，环厚 18 → 内半径 82 */
const HUE_RING_MASK = "radial-gradient(circle at 50% 50%, transparent 0 81px, #000 82px)";

const RING_SIZE = 200;
const RING_INNER_RADIUS = 82;
const RING_POINTER_RADIUS = 91;
const RING_POINTER_SIZE = 22;

export function AppearanceSection() {
  const { storageAvailable } = useTheme();

  // 离开本页时把未落盘的改动（连续操作的 250ms 防抖）立刻写下去
  useEffect(() => {
    return () => flushThemeWrite();
  }, []);

  return (
    <div className="max-w-5xl">
      {!storageAvailable ? (
        <div
          role="status"
          className="mb-5 flex items-start gap-2 rounded-control bg-warning/12 px-3 py-2 text-caption text-warning"
        >
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>当前环境无法保存外观设置，重启应用后会恢复默认。</span>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-6">
        <div className="min-w-0 space-y-5">
          <ModeCard />
          <ColorCard />
          {/* <xl：预览卡移到主题色卡之后、恢复默认之前，不 sticky */}
          <div className="xl:hidden">
            <PreviewCard />
          </div>
          <ResetRow />
        </div>

        <div className="hidden xl:sticky xl:top-6 xl:block xl:self-start">
          <PreviewCard />
        </div>
      </div>
    </div>
  );
}

// ============ 卡片外壳（复用其它设置页的视觉：rounded-xl bg-card ring-1 ring-foreground/10 p-6） ============

function Card({
  title,
  description,
  aside,
  children,
}: {
  title: string;
  description: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl bg-card ring-1 ring-foreground/10">
      <div className="p-6">
        <div className="mb-3 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-body font-medium">{title}</h2>
            {aside ? <div className="ml-auto">{aside}</div> : null}
          </div>
          <p className="text-caption leading-relaxed text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </section>
  );
}

// ============ 卡① 明暗模式 ============

function ModeCard() {
  const { mode, systemPref, setMode } = useTheme();
  const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);

  const systemHint =
    mode !== "system"
      ? ""
      : systemPref === null
        ? "当前系统：浅色（默认）"
        : `当前系统：${systemPref === "dark" ? "深色" : "浅色"}`;

  const move = (index: number, dir: number) => {
    // 不 wrap（符合 ARIA radio 惯例）；选中即生效
    const next = Math.min(MODE_OPTIONS.length - 1, Math.max(0, index + dir));
    if (next === index) return;
    setMode(MODE_OPTIONS[next].value);
    buttonsRef.current[next]?.focus();
  };

  return (
    <Card title="明暗模式" description="选择界面的明暗外观。跟随系统会随你的电脑设置自动切换。">
      <div
        role="radiogroup"
        aria-label="明暗模式"
        className="inline-grid h-8 grid-cols-3 items-center gap-0.5 rounded-control bg-secondary p-0.5"
      >
        {MODE_OPTIONS.map((option, index) => {
          const active = option.value === mode;
          const Icon = option.icon;
          return (
            <Button variant="text" size="sm" bareContent pressFeedback={false}
              key={option.value}
              ref={(node) => {
                buttonsRef.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              onClick={() => setMode(option.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                  event.preventDefault();
                  move(index, 1);
                } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                  event.preventDefault();
                  move(index, -1);
                }
              }}
              className={cn(
                "inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] px-3 text-label outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                // 选中段不用 bg-primary 填充（白字 on primary 仅 3.26:1，13px 中文不达标）
                active
                  ? "bg-card font-medium text-foreground shadow-sm ring-1 ring-foreground/10"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {option.label}
            </Button>
          );
        })}
      </div>

      {/* 固定占位：非 system 时留空，消除三态切换时下方卡片 20px 的上下跳动 */}
      <div aria-live="polite" className="mt-2.5 min-h-[1.25rem] text-caption text-muted-foreground">
        {systemHint}
      </div>
    </Card>
  );
}

// ============ 卡② 主题色 ============

function ColorCard() {
  const { hue, chroma, resolvedMode, tokens, applyPreset, setHue, setChroma, setHueCommit } = useTheme();
  const [copyDone, setCopyDone] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const primary = tokens[resolvedMode]["--primary"];
  const matchedPreset = matchPreset(hue, chroma);
  const percent = chromaToPercent(chroma);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const copyHex = () => {
    void navigator.clipboard
      .writeText(primary)
      .then(() => {
        setCopyDone(true);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopyDone(false), 1500);
      })
      .catch(() => {
        /* 剪贴板不可用：不提示、不影响其它功能 */
      });
  };

  return (
    <Card
      title="主题色"
      description="选择一个预设，或拖动色相环微调。系统会自动匹配文字明暗，保证清晰可读。"
    >
      <PresetPalette matched={matchedPreset} onPick={applyPreset} />

      <div className="mt-5 grid items-start gap-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-6">
        <HueRing hue={hue} onChange={setHue} />

        <div className="space-y-3">
          {/* 当前色行 */}
          <div className="flex items-center gap-2">
            <span className="h-7 w-7 shrink-0 rounded-control bg-primary ring-1 ring-foreground/10" />
            <span className="text-label font-mono tabular text-foreground">{primary}</span>
            <Button
              variant="text"
              size="md" iconOnly
              title="复制色值"
              aria-label="复制色值"
              onClick={copyHex}
              className="text-muted-foreground hover:text-foreground"
            >
              {copyDone ? (
                <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>
          </div>

          {/* 色相行 */}
          <HueNumberInput hue={hue} onCommit={setHueCommit} />

          {/* 饱和度行 */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <label htmlFor="theme-chroma" className="w-12 shrink-0 text-label text-foreground">
                饱和度
              </label>
              <input
                id="theme-chroma"
                type="range"
                min={0}
                max={100}
                step={1}
                value={percent}
                aria-label="饱和度"
                aria-valuetext={`${percent}%`}
                onChange={(event) => setChroma(percentToChroma(Number(event.target.value)))}
                className="theme-range h-4 min-w-0 flex-1"
                style={{ "--range-fill": `${percent}%` } as React.CSSProperties}
              />
              <span className="w-10 shrink-0 text-right text-caption tabular text-muted-foreground">
                {percent}%
              </span>
            </div>
            <div className="flex items-center justify-between pl-[60px] pr-[52px] text-caption text-muted-foreground">
              <span>柔和</span>
              <span>鲜明</span>
            </div>
          </div>

          {/* 承诺行：常驻、不随色相波动 */}
          <div className="mt-1 flex items-center gap-1.5 text-caption text-success">
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            文字对比度已自动校准
          </div>
        </div>
      </div>

      <p className="mt-4 text-caption leading-relaxed text-muted-foreground">
        为保证文字清晰，系统会自动微调颜色明暗；上方预览即为最终效果。
      </p>
    </Card>
  );
}

// 预设色板（radiogroup + roving tabindex）
function PresetPalette({
  matched,
  onPick,
}: {
  matched: { id: string; label: string; hue: number; chroma: number } | null;
  onPick: (preset: { hue: number; chroma: number }) => void;
}) {
  const { resolvedMode } = useTheme();
  const [focusIndex, setFocusIndex] = useState(0);
  const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const swatches = PRESET_SWATCHES[resolvedMode];

  const activeIndex = matched ? THEME_PRESETS.findIndex((p) => p.id === matched.id) : -1;
  const tabbableIndex = activeIndex >= 0 ? activeIndex : focusIndex;

  return (
    <div>
      <div role="radiogroup" aria-label="预设主题色" className="flex flex-wrap gap-2">
        {THEME_PRESETS.map((preset, index) => {
          const active = matched?.id === preset.id;
          return (
            <Button variant="text" size="md" bareContent pressFeedback={false}
              key={preset.id}
              ref={(node) => {
                buttonsRef.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={index === tabbableIndex ? 0 : -1}
              onClick={() => onPick(preset)}
              onFocus={() => setFocusIndex(index)}
              onKeyDown={(event) => {
                const dir =
                  event.key === "ArrowRight" || event.key === "ArrowDown"
                    ? 1
                    : event.key === "ArrowLeft" || event.key === "ArrowUp"
                      ? -1
                      : 0;
                if (dir === 0) return;
                event.preventDefault();
                const next = Math.min(THEME_PRESETS.length - 1, Math.max(0, index + dir));
                if (next === index) return;
                onPick(THEME_PRESETS[next]);
                buttonsRef.current[next]?.focus();
              }}
              className="flex w-[76px] flex-col items-center gap-1.5 rounded-card p-1.5 outline-none transition-colors hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span
                className={cn(
                  "relative flex h-11 w-11 items-center justify-center rounded-card ring-1 ring-foreground/10",
                  active && "ring-2 ring-ring ring-offset-2 ring-offset-card"
                )}
                style={{ backgroundColor: swatches[preset.id] }}
              >
                {active ? (
                  <Check
                    className="absolute bottom-0.5 right-0.5 h-3 w-3 text-primary-foreground"
                    aria-hidden="true"
                  />
                ) : null}
              </span>
              <span
                className={cn(
                  "text-caption",
                  active ? "font-medium text-foreground" : "text-muted-foreground"
                )}
              >
                {preset.label}
              </span>
            </Button>
          );
        })}
      </div>

      {/* 固定占位状态行：给「自定义」一个非颜色的文字表达，并承担读屏播报 */}
      <div aria-live="polite" className="mt-2 min-h-[1.25rem] text-caption text-muted-foreground">
        {matched ? `当前：${matched.label}（预设）` : "当前：自定义"}
      </div>
    </div>
  );
}

// 色相环：外径 200、环厚 18；内圈 r≤82 只聚焦不改值
function HueRing({ hue, onChange }: { hue: number; onChange: (hue: number) => void }) {
  const draggingRef = useRef(false);
  const frameRef = useRef<number | null>(null);
  const pendingRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, []);

  const queue = (value: number) => {
    const next = Math.min(360, Math.max(0, Math.round(value)));
    pendingRef.current = next;
    if (frameRef.current !== null) return;
    // 高刷屏下每帧最多派生一次（rAF 合并）
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending !== null) onChange(pending);
    });
  };

  const angleOf = (dx: number, dy: number) => {
    const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
    return deg < 0 ? deg + 360 : deg;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const rect = element.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    // 内圈只把焦点交给色相环（便于接着用键盘微调），不改色相
    if (Math.hypot(dx, dy) <= RING_INNER_RADIUS) {
      element.focus({ preventScroll: true });
      return;
    }
    element.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    queue(angleOf(dx, dy));
    event.preventDefault();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    queue(angleOf(dx, dy));
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1;
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        next = hue - step;
        break;
      case "ArrowRight":
      case "ArrowUp":
        next = hue + step;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = 360;
        break;
      case "PageUp":
        next = hue + 10;
        break;
      case "PageDown":
        next = hue - 10;
        break;
      default:
        return;
    }
    event.preventDefault();
    onChange(Math.min(360, Math.max(0, Math.round(next))));
  };

  const rad = (hue * Math.PI) / 180;
  const pointerLeft = RING_SIZE / 2 + RING_POINTER_RADIUS * Math.sin(rad) - RING_POINTER_SIZE / 2;
  const pointerTop = RING_SIZE / 2 - RING_POINTER_RADIUS * Math.cos(rad) - RING_POINTER_SIZE / 2;

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="色相"
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hue)}
      aria-valuetext={`色相 ${Math.round(hue)} 度`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={handleKeyDown}
      className="relative h-[200px] w-[200px] rounded-full outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50"
      style={{ touchAction: "none" }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          background: HUE_RING_GRADIENT,
          maskImage: HUE_RING_MASK,
          WebkitMaskImage: HUE_RING_MASK,
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[72px] w-[72px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-1 ring-foreground/10"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[26px] left-1/2 -translate-x-1/2 text-caption tabular text-muted-foreground"
      >
        色相 {Math.round(hue)}°
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-full bg-card shadow-sm ring-2 ring-foreground/20"
        style={{
          height: RING_POINTER_SIZE,
          width: RING_POINTER_SIZE,
          left: pointerLeft,
          top: pointerTop,
        }}
      />
    </div>
  );
}

// 色相数值输入：只在 Enter / 失焦时应用；Esc 放弃
function HueNumberInput({
  hue,
  onCommit,
}: {
  hue: number;
  onCommit: (hue: number) => void;
}) {
  // draft 记录"用户正在编辑的值 + 编辑开始时的 hue"：hue 被环/预设改动后自动作废（无需 effect 同步）
  const [draft, setDraft] = useState<{ value: string; base: number } | null>(null);
  const live = draft && draft.base === hue ? draft.value : String(Math.round(hue));

  const commit = () => {
    if (!draft || draft.base !== hue) {
      setDraft(null);
      return;
    }
    const raw = draft.value.trim();
    const parsed = Number(raw);
    setDraft(null);
    if (raw === "" || !Number.isFinite(parsed)) return; // 非法值 → 回退当前值
    const next = Math.min(360, Math.max(0, Math.round(parsed)));
    // 值未变不写入：避免"点进来又离开"把预设变成自定义
    if (next === Math.round(hue)) return;
    onCommit(next);
  };

  return (
    <div className="flex items-center gap-3">
      <label htmlFor="theme-hue-input" className="w-12 shrink-0 text-label text-foreground">
        色相
      </label>
      <input
        id="theme-hue-input"
        type="text"
        inputMode="numeric"
        aria-label="色相角度，0 到 360 度"
        value={live}
        onChange={(event) => setDraft({ value: event.target.value, base: hue })}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(null);
          }
        }}
        className="h-8 w-[72px] rounded-lg border border-input bg-transparent px-2 text-label tabular text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      <span aria-hidden="true" className="text-caption text-muted-foreground">
        °
      </span>
    </div>
  );
}

// ============ 卡③ 实时预览（只读，不进 Tab 序，不加 aria-live） ============

const PREVIEW_STATUS: Record<"idle" | "updating" | "saved", { text: string; dot: string; label: string }> = {
  idle: { text: "已生效", dot: "bg-success", label: "text-muted-foreground" },
  updating: { text: "更新中", dot: "bg-muted-foreground", label: "text-muted-foreground" },
  saved: { text: "已生效", dot: "bg-success", label: "text-foreground" },
};

const PREVIEW_BARS = [
  { height: "56%", className: "bg-chart-1" },
  { height: "84%", className: "bg-chart-2" },
  { height: "40%", className: "bg-chart-3" },
  { height: "96%", className: "bg-chart-4" },
  { height: "28%", className: "bg-chart-5" },
];

// 预览宽度从规格的 300px 上调到 380px：300px 的内容区仅约 204px，
// 侧栏/标题行/徽标组无法单行容纳；这里的每行都要求不换行（见下方 nowrap），
// 因此右列必须给够宽度，输入框/色相环的左列仍有充足空间。
function PreviewCard() {
  const { status } = useTheme();
  const current = PREVIEW_STATUS[status];

  return (
    <Card
      title="实时预览"
      description="预览即最终效果。切换明暗或拖动色相环，这里立刻同步。"
      aside={
        <span className={cn("flex shrink-0 items-center gap-1.5 whitespace-nowrap text-caption", current.label)}>
          <span
            key={status}
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              current.dot,
              // 刚落盘时的小圆点淡入：纯视觉静默确认，不做位移；reduce 偏好下不播放
              status === "saved" && "animate-[theme-status-in_180ms_ease-out] motion-reduce:animate-none"
            )}
          />
          {current.text}
        </span>
      }
    >
      <div className="rounded-card bg-background p-3">
        {/* 迷你侧栏：整行不换行，4 个 chip 恒定单行 */}
        <div className="flex flex-nowrap gap-1.5 whitespace-nowrap">
          <span className="flex h-7 shrink-0 items-center rounded-control border-l-2 border-primary bg-primary-soft px-2 text-caption font-medium text-primary-ink">
            仪表盘
          </span>
          {["收银台", "会员", "商品"].map((label) => (
            <span
              key={label}
              className="flex h-7 shrink-0 items-center rounded-control bg-secondary/70 px-2 text-caption text-muted-foreground"
            >
              {label}
            </span>
          ))}
        </div>

        {/* 迷你卡片 */}
        <div className="mt-3 rounded-control bg-card p-3 ring-1 ring-foreground/10">
          {/* 标题行：金额、主按钮、链接全部 shrink-0 + nowrap，避免被挤压换行 */}
          <div className="flex flex-nowrap items-center gap-2 whitespace-nowrap">
            <span className="shrink-0 text-label text-foreground">今日营业额</span>
            <span className="shrink-0 tabular text-body font-semibold text-foreground">¥12,480</span>
            <span className="ml-auto flex shrink-0 items-center gap-2">
              <span className="flex h-7 shrink-0 items-center rounded-control bg-primary px-2.5 text-caption font-medium text-primary-foreground">
                保存
              </span>
              <span className="shrink-0 text-caption text-primary-ink underline underline-offset-4">查看详情</span>
            </span>
          </div>

          {/* 语义徽标组：单行不换行（原 flex-wrap 是窄列妥协，现已加宽右列） */}
          <div className="mt-2.5 flex flex-nowrap gap-1.5 whitespace-nowrap">
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-success/10 px-2 text-caption text-success">
              <Check className="h-3 w-3" aria-hidden="true" />
              成功
            </span>
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 text-caption text-warning">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              警告
            </span>
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-info/10 px-2 text-caption text-info">
              <Info className="h-3 w-3" aria-hidden="true" />
              信息
            </span>
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-destructive/10 px-2 text-caption text-destructive">
              <X className="h-3 w-3" aria-hidden="true" />
              危险
            </span>
          </div>

          <div className="mt-3 flex h-14 items-end gap-1.5">
            {PREVIEW_BARS.map((bar) => (
              <span
                key={bar.className}
                className={cn("w-[10px] rounded-t-[3px]", bar.className)}
                style={{ height: bar.height }}
              />
            ))}
          </div>
          <p className="mt-1.5 whitespace-nowrap text-caption text-muted-foreground">系列 1 跟随主题色，其余固定</p>
        </div>
      </div>
    </Card>
  );
}

// ============ 恢复默认（非卡片：分隔线 + 左右行） ============

function ResetRow() {
  const { isDefault, reset } = useTheme();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<"none" | "already" | "done">("none");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = (kind: "already" | "done") => {
    setNotice(kind);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setNotice("none"), 2500);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <div className="border-t border-border/60 pt-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div role="status">
          <div className="text-body font-medium text-foreground">恢复默认外观</div>
          {notice === "done" ? (
            <div className="mt-1 flex items-center gap-1.5 text-caption text-success">
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              已恢复默认
            </div>
          ) : notice === "already" ? (
            <div className="mt-1 text-caption text-muted-foreground">当前已是默认外观</div>
          ) : (
            <div className="mt-1 text-caption text-muted-foreground">
              主题色回到珊瑚橙，明暗模式回到跟随系统。
            </div>
          )}
        </div>

        <Button
          variant="outline"
          size="md"
          onClick={() => {
            // 已经是默认时不再弹确认框：这一确认毫无意义
            if (isDefault) {
              flash("already");
              return;
            }
            setConfirmOpen(true);
          }}
        >
          恢复默认
        </Button>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="恢复默认外观？"
        description="主题色将恢复为珊瑚橙，明暗模式恢复为跟随系统。你的自定义配色会被清除。"
        confirmLabel="确认恢复"
        tone="destructive"
        onConfirm={() => {
          setConfirmOpen(false);
          reset();
          flash("done");
        }}
      />
    </div>
  );
}
