"use client";

import { useCallback } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/providers/theme-provider";
import {
  THEME_COMPONENT_ANIM_MS,
  THEME_WIPE_DURATION_MS,
} from "@/lib/theme/view-transition";

/**
 * 顶栏明暗快捷切换：单键二值翻转。
 *
 * ## 图标显隐为什么交给 CSS
 *
 * head 里的内联脚本在首帧前就写好了 <html> 的 .dark，所以"浅色 Moon / 深色 Sun"
 * 从首字节起就是对的，不必等 React 水合（若用 React 条件渲染，深色用户首帧会先看到
 * 一眼 Moon 再翻成 Sun —— 颜色不闪，只有图标字形晚一帧）。两个图标同处一个 Button 内，
 * 按钮节点不重挂载，焦点/焦点环不丢；图标都带 aria-hidden，读屏只读 Button 的
 * aria-label（按 resolvedMode 算）。
 *
 * ## 两段式动画：先形变，再扩散
 *
 * 点击后：
 * 1. **阶段一（形变）**：给 <html> 打上 `data-theme-morph="dark|light"`，图标立刻
 *    交叉旋转到目标字形。此时 .dark 还没翻，主题外观不变。
 * 2. **阶段二（扩散）**：等形变播完，由 theme-provider 启动 View Transitions 圆形扩散，
 *    在扩散回调里才真正翻转 .dark。
 *
 * 分两段的原因：VT 的 old 层是**静态快照**、new 层是**实时渲染**。若形变与扩散并行，
 * 扩散扫过按钮的那一瞬间，old 层显示旧字形、new 层显示新字形 → 视觉上跳一下，
 * 圆心也因此失去锚点（看起来像"扩散中心不在按钮上"）。分两段后，old 快照拍到的
 * 已经是形变终态，两层一致，扩散扫过不再跳变。
 *
 * 刻意不做（见 docs/plans/theme-entry-ux.md §2.5 / §2.8）：
 * - 不加 aria-pressed / role="switch"：按钮名描述的是"将要执行的动作"，再叠一套状态语义会冲突；
 * - 不加下拉/三态菜单：三态只在「系统设置 → 界面外观」里；
 * - 不弹 toast：图标互换本身就是反馈。
 */
export function ThemeToggle() {
  const { resolvedMode, mode, toggleMode } = useTheme();
  const isDark = resolvedMode === "dark";
  const label = `${isDark ? "切换到浅色模式" : "切换到深色模式"}${
    mode === "system" ? "（当前跟随系统）" : ""
  }`;

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      // 圆心取**主题图标**中心（不是整个按钮）：按钮外壳含内边距/悬停区，以图标为锚点
      // 才与用户视觉上"从图标炸开"一致。图标容器本身就是 16×16 的叠放双图标，中心即图标中心。
      const icon = event.currentTarget.querySelector<HTMLElement>("[data-theme-origin]");
      const rect = (icon ?? event.currentTarget).getBoundingClientRect();
      const origin = {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
      // 阶段一：图标开始形变。morph 目标态 = 点击后的目标外观，
      // 由 CSS 的 `html[data-theme-morph]` 规则覆盖 `.dark` 规则（特异性更高）。
      // theme-provider 在真正换肤时（applyToDom）会清掉这个标记。
      document.documentElement.dataset.themeMorph = isDark ? "light" : "dark";
      toggleMode(origin, THEME_WIPE_DURATION_MS, THEME_COMPONENT_ANIM_MS);
    },
    [isDark, toggleMode]
  );

  return (
    <Button
      variant="text"
      size="md" iconOnly
      onClick={handleClick}
      title={label}
      aria-label={label}
      className="text-muted-foreground hover:text-foreground"
    >
      {/* 两个图标绝对定位叠放：容器尺寸由图标自身决定，外壳不变；data-theme-origin 是扩散圆心锚点 */}
      <span
        className="relative block h-4 w-4"
        aria-hidden="true"
        data-theme-origin=""
      >
        <Moon className="petera-theme-icon petera-theme-icon-moon absolute inset-0 h-4 w-4" />
        <Sun className="petera-theme-icon petera-theme-icon-sun absolute inset-0 h-4 w-4" />
      </span>
    </Button>
  );
}
