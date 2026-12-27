"use client";

import { cn } from "@/lib/utils";

type CollapseProps = {
  open: boolean;
  className?: string;
  children: React.ReactNode;
};

/**
 * 文档流内的展开/收起容器。
 * 用 grid 行高 0fr ↔ 1fr 过渡（与侧栏分组折叠一致），内容常驻 DOM，
 * 避免条件渲染时元素瞬间出现/消失导致的布局跳动。
 * 收起时通过 inert 移出焦点顺序与无障碍树。
 */
export function Collapse({ open, className, children }: CollapseProps) {
  return (
    <div
      className={cn(
        "petera-collapse grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        className
      )}
      data-collapse-open={open ? "true" : "false"}
      inert={!open}
    >
      <div className="petera-collapse-inner min-h-0">{children}</div>
    </div>
  );
}
