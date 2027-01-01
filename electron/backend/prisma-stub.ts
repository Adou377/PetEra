// 主进程侧的 prisma 单例替身：esbuild 将 "@/lib/prisma" 导入重定向到本文件，
// 使 src/lib/* 与 backend handlers 中的 `import { prisma } from "@/lib/prisma"` 无需改动即可复用运行时实例。
// 前提：加载本模块时 runtime 已 init（esbuild 打包 ESM，静态 import 会在 main.ts 起步先执行，
// 故业务模块一律通过动态 import 在 initRuntime 之后加载，见 register.ts / startup.ts 的加载方式）。
import { tenantScopedPrisma } from "@/lib/tenant-db";
import { getPrisma } from "./runtime";

// 业务层统一经租户作用域访问：请求级 storeId 由服务端会话注入，禁止前端指定
export const prisma = tenantScopedPrisma(getPrisma());
export default prisma;