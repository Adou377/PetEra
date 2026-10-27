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
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // 开发脚本：tsx 运行 ledger 验证用的 server-only 桩
    "scripts/server-only-stub.cjs",
    // 构建中间产物
    "dist/**",
    // Prisma 生成代码（机器生成，不参与 lint）
    "src/generated/**",
    // Node CJS 构建脚本（require 合法）
    "scripts/*.cjs",
  ]),
]);

export default eslintConfig;
