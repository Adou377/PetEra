"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/providers/theme-provider";

/**
 * 顶栏明暗快捷切换：单键二值翻转。
 *
 * 图标显隐**交给 CSS**（`dark:` 变体 = `:is(.dark *)`）：head 里的内联脚本在首帧前就
 * 写好了 <html> 的 .dark，所以"浅色 Moon / 深色 Sun"从首字节起就是对的，不必等 React
 * 水合（若用 React 条件渲染，深色用户首帧会先看到一眼 Moon 再翻成 Sun —— 颜色不闪，
 * 只有图标字形晚一帧）。两个图标同处一个 Button 内，按钮节点不重挂载，焦点/焦点环不丢；
 * 图标都带 aria-hidden，读屏只读 Button 的 aria-label（按 resolvedMode 算）。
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

  return (
    <Button
      variant="text"
      size="md" iconOnly
      onClick={toggleMode}
      title={label}
      aria-label={label}
      className="text-muted-foreground hover:text-foreground"
    >
      <Moon className="h-4 w-4 dark:hidden" aria-hidden="true" />
      <Sun className="hidden h-4 w-4 dark:block" aria-hidden="true" />
    </Button>
  );
}
