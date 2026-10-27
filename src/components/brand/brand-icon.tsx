import { cn } from "@/lib/utils";

/**
 * 宠纪 PetEra 品牌图形标（珊瑚橙圆底 + 白色爪印）。
 * 内联 SVG：静态导出 + file:// 下不依赖图片资源路径，任意 DPI 清晰，
 * 颜色跟随主题变量（深色模式自动使用深色板珊瑚橙）。
 */
export function BrandIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={cn("text-primary", className)}
      fill="currentColor"
      role="img"
      aria-label="宠纪 PetEra"
    >
      <circle cx="32" cy="32" r="30" />
      <g fill="#ffffff">
        <ellipse cx="24.2" cy="21.6" rx="4.6" ry="6.0" transform="rotate(-18 24.2 21.6)" />
        <ellipse cx="39.8" cy="21.6" rx="4.6" ry="6.0" transform="rotate(18 39.8 21.6)" />
        <ellipse cx="18.6" cy="29.4" rx="4.4" ry="5.6" transform="rotate(-32 18.6 29.4)" />
        <ellipse cx="45.4" cy="29.4" rx="4.4" ry="5.6" transform="rotate(32 45.4 29.4)" />
        <path d="M20.2 40.6c0-5.2 4.2-7.4 7.3-4.6 1.3 1.2 2.8 1.8 4.5 1.8s3.2-.6 4.5-1.8c3.1-2.8 7.3-.6 7.3 4.6 0 6.2-4.7 9.4-11.8 9.4s-11.8-3.2-11.8-9.4z" />
      </g>
    </svg>
  );
}
