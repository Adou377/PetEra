"use client";

// 系统设置 · 子页「界面外观」。
//
// 与其它设置子页刻意不同（见 docs/plans/theme-entry-ux.md §3.1）：
// - 零服务端数据：不包 SettingsDataGate、不调 useSettingsData、永远没有骨架屏；
// - 即时生效即保存：无保存按钮、不接 unsaved-guard（不 useUnsavedGuard / 不 setDirty）；
// - 不用 SettingsSection，全宽裸容器 + 两栏 grid（右列预览卡固定 380px，左列自适应）。
import { useEffect, useRef, useState } from "react";
import type { TabsRootChangeEventDetails } from "@base-ui/react/tabs";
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
import { Hint } from "@/components/ui/hint";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { isThemeMode } from "@/lib/theme/storage";
import {
  THEME_COMPONENT_ANIM_MS,
  THEME_WIPE_DURATION_SETTINGS_MS,
} from "@/lib/theme/view-transition";
import { useTheme, flushThemeWrite } from "@/providers/theme-provider";
import {
  THEME_PRESETS,
  deriveTokens,
  matchPreset,
  normalizeHex,
  type ResolvedMode,
  type ThemeMode,
  type ThemeTokens,
} from "@/lib/theme/color";

// ============ 静态数据 ============

const MODE_OPTIONS: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
  { value: "system", label: "跟随系统", icon: Monitor },
];

/** 预设色块：浅色即预设 hex，深色由同一套派生规则算出（模块级算一次） */
const PRESET_SWATCHES: Record<ResolvedMode, Record<string, string>> = {
  light: Object.fromEntries(THEME_PRESETS.map((p) => [p.id, p.hex])),
  dark: Object.fromEntries(THEME_PRESETS.map((p) => [p.id, deriveTokens(p.hex).dark["--primary"]])),
};

export function AppearanceSection() {
  const { storageAvailable } = useTheme();

  // 离开本页时把未落盘的改动（连续操作的 250ms 防抖）立刻写下去
  useEffect(() => {
    return () => flushThemeWrite();
  }, []);

  return (
    <div className="w-full">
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
  description?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl bg-card ring-1 ring-foreground/10">
      <div className="p-6">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="relative text-body font-medium pr-5">
            {title}
            {description ? <Hint>{description}</Hint> : null}
          </h2>
          {aside ? <div className="ml-auto">{aside}</div> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

// ============ 卡① 明暗模式 ============

/**
 * 三段各自的主色 swatch：取自主题运行时的**真实派生 token**（deriveTokens 的输出），
 * 不是写死色值 —— 改了主题色，swatch 自动跟着变，不新增第二套真相。
 * 语义收益：用户能直接看出"浅色下品牌色偏暖、深色下会提亮"。
 */
function modeSwatchColor(
  mode: ThemeMode,
  tokens: ThemeTokens,
  systemPref: ResolvedMode | null
): string {
  if (mode === "light") return tokens.light["--primary"];
  if (mode === "dark") return tokens.dark["--primary"];
  // 跟随系统：按系统偏好实际会落到的那套
  return (systemPref ?? "light") === "dark"
    ? tokens.dark["--primary"]
    : tokens.light["--primary"];
}

function ModeCard() {
  const { mode, systemPref, tokens, setMode } = useTheme();

  const systemHint =
    mode !== "system"
      ? ""
      : systemPref === null
        ? "跟随系统 · 当前为浅色（默认）"
        : `跟随系统 · 当前为${systemPref === "dark" ? "深色" : "浅色"}`;

  const handleValueChange = (
    value: string,
    eventDetails: TabsRootChangeEventDetails
  ) => {
    if (!isThemeMode(value)) return;
    // Base UI 的 eventDetails.event 是**原生事件**（鼠标点击 / 键盘 Enter-Space 激活
    // 产生的 click）。两种路径的 target 都指向被激活的那个 trigger，故圆心取法一致。
    // target 可能是 trigger 内的子元素（如 swatch），故向上 closest 到 trigger 本身。
    const target = eventDetails.event.target as HTMLElement | null;
    const trigger = target?.closest(
      '[data-slot="tabs-trigger"]'
    ) as HTMLElement | null;
    // 圆心取**主题图标**中心（不是整段 trigger）：trigger 里还有主色 swatch 和文字，
    // 整段中心会明显偏向右侧文字，看起来"圆心不在图标上"。图标由 data-theme-mode-icon 标记。
    const icon = trigger?.querySelector<HTMLElement>("[data-theme-mode-icon]");
    const rect = (icon ?? trigger)?.getBoundingClientRect();
    const origin = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }; // 兜底：视口中心
    // 两段式：阶段一让 Tabs 指示器滑到新位置（THEME_COMPONENT_ANIM_MS），
    // 阶段二才启动圆形扩散。
    // 顺序执行的关键：扩散的 old 快照拍到的已是"指示器已到位"的状态，
    // 扩散扫过这一段时不会出现新旧两个指示器。
    setMode(
      value,
      origin,
      THEME_WIPE_DURATION_SETTINGS_MS,
      THEME_COMPONENT_ANIM_MS,
    );
  };

  return (
    <Card title="明暗模式">
      {/* 复用全站通用 Tabs：滑动指示器与键盘导航由 Base UI 统一提供 */}
      <Tabs value={mode} onValueChange={handleValueChange}>
        <TabsList variant="soft">
          {MODE_OPTIONS.map((option) => {
            const Icon = option.icon;
            return (
              <TabsTrigger key={option.value} value={option.value}>
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-[3px] ring-1 ring-foreground/10"
                  style={{
                    backgroundColor: modeSwatchColor(
                      option.value,
                      tokens,
                      systemPref
                    ),
                  }}
                />
                <Icon className="h-3.5 w-3.5" aria-hidden="true" data-theme-mode-icon="" />
                {option.label}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </Tabs>

      {/* 固定占位：非 system 时留空，消除三态切换时下方卡片 20px 的上下跳动 */}
      <div aria-live="polite" className="mt-2.5 min-h-[1.25rem] text-caption text-muted-foreground">
        {systemHint}
      </div>
    </Card>
  );
}

// ============ 卡② 主题色 ============

function ColorCard() {
  const { hex, setHex, setHexCommit } = useTheme();
  const [copyDone, setCopyDone] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const matchedPreset = matchPreset(hex);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const copyHex = () => {
    void navigator.clipboard
      .writeText(hex)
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
    <Card title="主题色">
      <PresetPalette matched={matchedPreset} onPick={setHexCommit} />

      <div className="mt-5 space-y-3">
        {/* 色值输入：浅色主色以用户输入的 HEX 为准，深色侧自动派生 */}
        <div className="flex items-center gap-2">
          <label htmlFor="theme-hex-input" className="w-12 shrink-0 text-label text-foreground">
            色值
          </label>
          <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-control ring-1 ring-foreground/10 transition-all hover:ring-2 hover:ring-ring">
            <span aria-hidden="true" className="block h-full w-full" style={{ backgroundColor: hex }} />
            <input
              type="color"
              value={hex}
              onChange={(event) => setHex(event.target.value)}
              onBlur={(event) => setHexCommit(event.target.value)}
              aria-label="拾取主题色"
              title="拾取主题色"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>
          <HexInput hex={hex} onCommit={setHexCommit} />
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

        {/* 承诺行：常驻、不随色值波动 */}
        <div className="flex items-center gap-1.5 text-caption text-success">
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          明暗两套配色与文字对比度自动校准
        </div>
      </div>
    </Card>
  );
}

// 预设色板（radiogroup + roving tabindex）
function PresetPalette({
  matched,
  onPick,
}: {
  matched: { id: string; label: string; hex: string } | null;
  onPick: (hex: string) => void;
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
              onClick={() => onPick(preset.hex)}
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
                onPick(THEME_PRESETS[next].hex);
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

// HEX 色值输入：只在 Enter / 失焦时应用；Esc 放弃
function HexInput({ hex, onCommit }: { hex: string; onCommit: (hex: string) => void }) {
  // draft 记录"用户正在编辑的值 + 编辑开始时的 hex"：hex 被取色器/预设改动后自动作废
  const [draft, setDraft] = useState<{ value: string; base: string } | null>(null);
  const live = draft && draft.base === hex ? draft.value : hex;

  const commit = () => {
    if (!draft || draft.base !== hex) {
      setDraft(null);
      return;
    }
    const next = normalizeHex(draft.value);
    setDraft(null);
    // 非法值回退当前值；值未变不写入（避免"点进来又离开"把预设变成自定义）
    if (!next || next === hex) return;
    onCommit(next);
  };

  return (
    <input
      id="theme-hex-input"
      type="text"
      autoComplete="off"
      spellCheck={false}
      aria-label="主题色 HEX 色值，例如 #E9663E"
      placeholder="#E9663E"
      value={live}
      onChange={(event) => setDraft({ value: event.target.value, base: hex })}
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
      className="h-8 w-[104px] rounded-lg border border-input bg-transparent px-2 text-label font-mono tabular text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
    />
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
