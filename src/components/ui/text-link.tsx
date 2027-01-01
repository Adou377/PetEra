import Link from "next/link";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * 句内文字链接（站内跳转）：主题色 + 常驻下划线 + 与按钮一致的按压下沉反馈。
 *
 * 全站唯一实现：正文里的文字跳转一律用它，禁止裸 `<Link>` 拼样式
 * （裸 `<Link>` 没有 `.petera-link` 按压反馈，且容易漏掉主题色）。
 * 按钮外观的跳转仍用 `<Button variant="link" render={<Link href=... />}>`；
 * 侧边栏 / 设置子导航等导航项保留 `<Link>` + `.petera-link`。
 */
export function TextLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      className={cn(
        "petera-link inline-block text-primary-ink underline underline-offset-2",
        className
      )}
    />
  );
}
