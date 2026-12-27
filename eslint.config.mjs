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

      // 按钮强制复用：全站所有按钮必须使用 @/components/ui/button 的 Button。
      // 规范与 variant × size × danger × 状态 props 见 docs/组件复用规则.md。
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXOpeningElement[name.name='button']",
          message:
            "禁止直接使用原生 <button>：请改用 @/components/ui/button 的 Button（统一 variant / size / 点击反馈 / 内容过渡）。",
        },
        {
          selector:
            "JSXOpeningElement[name.type='JSXMemberExpression'][name.object.name='motion'][name.property.name='button']",
          message:
            "禁止直接使用 motion.button：请使用 Button 的 loading / success / contentKey / stableWidth props 实现过渡。",
        },
        {
          selector: "JSXOpeningElement[name.name='a']",
          message:
            "禁止原生 <a>：站内跳转用 next/link 的 Link；按钮外观的跳转用 <Button render={<Link href=... />}>（统一交互与过渡）；句内文字链接可直接用 <Link>。",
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
    // 历史截图探针临时目录
    ".screenshots/**",
  ]),
]);

export default eslintConfig;
