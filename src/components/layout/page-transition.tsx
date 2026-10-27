"use client";

import { motion, useReducedMotion } from "motion/react";
import { usePathname } from "next/navigation";
import { pageTransition } from "@/lib/design/motion";

/**
 * 路由级页面切换动画：按 pathname 重新挂载内容区，
 * 侧栏/顶栏保持不动，只有当前页面淡入并轻微上浮。
 * 系统开启"减少动态效果"时降级为纯淡入。
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      key={pathname}
      // h-full 保持收银台等整高分栏页面的高度链路不被包装层打断
      className="h-full"
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0.15 } : pageTransition}
    >
      {children}
    </motion.div>
  );
}
