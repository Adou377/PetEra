import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // IPC handler 常以 _args/_ctx 占位未用参数，允许下划线前缀
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],

      // 禁止原生系统弹窗：桌面端会弹出操作系统样式的窗口，破坏应用内体验。
      // 危险/不可撤销操作统一走 ConfirmDialog；单行文本输入走 PromptDialog；
      // 轻量提示走 sonner 的 toast。
      "no-restricted-globals": [
        "error",
        {
          name: "alert",
          message:
            "禁止使用原生 alert：请改用 sonner 的 toast.error / toast.warning。",
        },
        {
          name: "confirm",
          message:
            "禁止使用原生 confirm：请改用 @/components/ui/confirm-dialog 的 ConfirmDialog 组件。",
        },
        {
          name: "prompt",
          message:
            "禁止使用原生 prompt：请改用 @/components/ui/prompt-dialog 的 PromptDialog 组件。",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "window",
          property: "alert",
          message:
            "禁止使用原生 window.alert：请改用 sonner 的 toast.error / toast.warning。",
        },
        {
          object: "window",
          property: "confirm",
          message:
            "禁止使用原生 window.confirm：请改用 @/components/ui/confirm-dialog 的 ConfirmDialog 组件。",
        },
        {
          object: "window",
          property: "prompt",
          message:
            "禁止使用原生 window.prompt：请改用 @/components/ui/prompt-dialog 的 PromptDialog 组件。",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // 构建中间产物
    "dist/**",
    // Prisma 生成代码（机器生成，不参与 lint）
    "src/generated/**",
    // Node CJS 构建脚本（require 合法）
    "scripts/*.cjs",
  ]),
]);

export default eslintConfig;
