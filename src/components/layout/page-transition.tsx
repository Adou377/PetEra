"use client";

import { motion, useReducedMotion } from "motion/react";
import { usePathname } from "next/navigation";
import { pageTransition } from "@/lib/design/motion";

/**
 * 系统设置的子页共享同一个动画节点：切换 /settings/<section> 时只更新内容，
 * 不整页重挂载，避免 layout 里的数据 Provider 缓存与子导航滚动位置被重置。
 */
function transitionKey(pathname: string): string {
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return "/settings";
  return pathname;
}

/**
 * 自然流内容页（设置 / 帮助 / 看板）：不锁定高度，内容超出时随内容增长，
 * 滚动到底仍保留 main 的底部内边距（否则 h-full 的溢出内容会覆盖 padding-bottom，紧贴窗口底部）。
 * 其余页面（收银台、各类 ListPageShell 列表页）依赖确定高度做内部滚动，保持 h-full。
 */
const FLOW_SECTION_PREFIXES = ["/settings", "/help", "/dashboard"] as const;

function usesNaturalHeight(pathname: string): boolean {
  return FLOW_SECTION_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * 路由级页面切换动画：按聚合后的 key 重新挂载内容区，
 * 侧栏/顶栏保持不动，只有当前页面淡入并轻微上浮。
 * 系统开启"减少动态效果"时降级为纯淡入。
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      key={transitionKey(pathname)}
      // 整高页面保持 h-full 链路；自然流内容页用 min-h-full，避免内容溢出覆盖底部留白
      className={usesNaturalHeight(pathname) ? "min-h-full" : "h-full"}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0.15 } : pageTransition}
    >
      {children}
    </motion.div>
  );
}
