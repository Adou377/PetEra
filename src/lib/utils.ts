import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// 自定义排版 token（globals.css 的 .text-display / title / body / label / caption）不在
// tailwind-merge 默认字号表里，会被误判为文字颜色类：当它排在 text-primary-ink 等颜色类之后时，
// 冲突裁剪会把主题色类删掉（链接按钮因此退化成继承的灰字）。显式登记进 font-size 组避免误删。
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["display", "title", "body", "label", "caption"] }],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
