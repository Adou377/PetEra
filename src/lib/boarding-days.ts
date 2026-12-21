// 寄养计费天数（纯函数）：客户端组件 / Next 服务端 / Electron 主进程共用同一口径。
//
// 为什么独立成文件：`src/lib/boarding.ts` 带 `import "server-only"` 且依赖 prisma，
// 客户端组件无法引用它；本模块必须保持零依赖（不得引入 server-only / prisma / node:*），
// 否则会被打进浏览器包导致构建或运行失败。
//
// 口径：按「本地自然日」计费 —— 当天入住当天离店 = 1 天；跨天 = (离店自然日 - 入住自然日) + 1。

/**
 * 寄养计费天数（最少 1 天）。
 * 入参支持 Date / ISO 字符串 / 时间戳，三处调用方传的类型不同但口径必须一致。
 */
export function boardingDays(
  checkInAt: Date | string | number,
  checkOutAt: Date | string | number
): number {
  const a = new Date(checkInAt);
  a.setHours(0, 0, 0, 0);
  const b = new Date(checkOutAt);
  b.setHours(0, 0, 0, 0);
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
}
