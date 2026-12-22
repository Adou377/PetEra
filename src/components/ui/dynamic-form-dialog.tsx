"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogSplit,
  DialogSplitMain,
  DialogTitle,
} from "@/components/ui/dialog";

/** 动态表单项弹窗可用尺寸：单栏语义档（confirm / form）不适配两栏布局 */
type DynamicFormDialogSize = "formWide" | "wide" | "workspace";

/**
 * 动态表单项弹窗 —— 两栏骨架：吸顶标题 + 左栏固定摘要区 + 右栏独立滚动 +
 * 固定底部操作条；窄屏（sm 以下）降级为上下堆叠。
 *
 * ⚠️ 使用限制：**仅限「可动态新增表单项」的表单弹窗**（如新建会员时同时录入
 * 多只宠物）。此类表单高度与内容量不固定，才需要左栏固定 + 右栏滚动的结构；
 * 普通定长表单请直接用 Dialog + DialogContent，不要套用本组件。
 *
 * 底部操作条在 <form> 之外：传入 formId 后两栏整体包进该表单，
 * 提交按钮用 form 属性关联即可。
 *
 * 弹窗高度跟随内容平滑过渡：动态表单项增删会改变弹窗整体高度，直接跟随会生硬跳变。
 * 由 ResizeObserver 捕获右栏内容尺寸变化，测量时先把弹窗临时置回 auto 取自然高度
 * （仍受 max-h-[90dvh] 兜底，超出后右栏滚动），再写回显式高度交给 CSS transition
 * （height 200ms ease-out，与全局 Collapse 手感一致；prefers-reduced-motion 下禁用）。
 */
export function DynamicFormDialog({
  open,
  onOpenChange,
  title,
  hint,
  aside,
  footer,
  size = "workspace",
  formId,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  /** 标题旁的说明提示（收进 Tooltip，避免占一行） */
  hint?: React.ReactNode;
  /** 左栏固定内容：摘要 / 基础信息，不参与滚动 */
  aside: React.ReactNode;
  /** 固定底部操作条（可选；不传则无底部分隔条） */
  footer?: React.ReactNode;
  size?: DynamicFormDialogSize;
  /** 传入时把两栏包进 <form id>，配合 onSubmit 使用 */
  formId?: string;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  /** 右栏内容：动态添加的表单项，独立滚动 */
  children: React.ReactNode;
}) {
  // 用 callback ref 持有右栏内容节点：Base UI 的 Popup 在 open 翻 true 后延后一个
  // commit 才挂载（为支持 data-starting-style 入场动画），普通 ref + open 依赖的
  // effect 拿不到节点且不会重跑，必须在节点真正挂载时触发。
  const [contentEl, setContentEl] = useState<HTMLDivElement | null>(null);

  // 高度平滑过渡：右栏内容包裹层是唯一随内容自然伸缩、不随弹窗拉伸的节点，
  // 其尺寸变化即内容高度变化的信号；弹窗高度本身由这里显式驱动。
  useEffect(() => {
    if (!contentEl) return;
    const popup = contentEl.closest<HTMLElement>('[data-slot="dialog-content"]');
    if (!popup) return;

    // 测量自然高度。注意：全局 CSS 开启了 interpolate-size: allow-keywords，
    // 且弹窗带 height 过渡——直接写 height: auto 时 used height 处于过渡起点
    // （旧值），瞬时读 offsetHeight 拿到的是插值起点而非自然高度；必须临时
    // 关掉过渡再测。
    const measure = () => {
      const prev = popup.style.height;
      popup.style.transitionProperty = "none";
      popup.style.height = "auto";
      const natural = popup.offsetHeight;
      const target = `${natural}px`;

      if (prev && prev === target) {
        // 目标与当前一致（很可能正处于向该目标的过渡中）：恢复现场即可，
        // 不重设高度，避免打断进行中的过渡。
        popup.style.height = prev;
        popup.style.transitionProperty = "height";
        return;
      }

      // 先写回旧高度并强制同步布局，形成过渡的 before-change 快照；
      // 再开启过渡写目标高度，由 CSS transition 完成 旧值 → 新值 的平滑过渡。
      popup.style.height = prev || "auto";
      void popup.offsetHeight;
      popup.style.transitionProperty = "height";
      popup.style.height = target;
    };

    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      popup.style.transitionProperty = "height";
      popup.style.transitionDuration = "200ms";
      popup.style.transitionTimingFunction = "ease-out";
    }

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(contentEl);
    // 视口尺寸影响 90dvh 兜底与窄屏堆叠布局，需要重新校准
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      popup.style.height = "";
      popup.style.transitionProperty = "";
      popup.style.transitionDuration = "";
      popup.style.transitionTimingFunction = "";
    };
  }, [contentEl]);

  const panes = (
    <DialogSplit>
      {/* 左栏：固定摘要区，窄屏时置于顶部 */}
      <div className="w-full shrink-0 space-y-3 sm:w-[264px] sm:border-r sm:border-border/60 sm:pr-4">
        {aside}
      </div>
      {/* 右栏：动态表单项，独立滚动；sm 起左侧有分割线，留出与摘要区对称的间距 */}
      <DialogSplitMain className="sm:pl-4">
        <div ref={setContentEl} className="space-y-3">
          {children}
        </div>
      </DialogSplitMain>
    </DialogSplit>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size={size} layout="split">
        <DialogHeader>
          <DialogTitle hint={hint}>{title}</DialogTitle>
        </DialogHeader>
        {formId ? (
          <form id={formId} onSubmit={onSubmit} className="flex min-h-0 min-w-0 flex-1">
            {panes}
          </form>
        ) : (
          panes
        )}
        {footer ? <DialogFooter>{footer}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}
