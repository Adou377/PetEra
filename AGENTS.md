<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# PetEra Agent 规则

本规则适用于任何在本仓库工作的 AI Agent（Trae / WorkBuddy / Codex / Cursor 等）。

## 组件复用（强制）

- 写任何 UI 代码前，**必读 `docs/组件复用规则.md`** 并按其中的判定流程执行。
- 优先复用 `src/components/ui`、`src/components/layout` 中的自封装组件；需求命中清单场景时禁止手写替代实现（重复造轮子）。
- 现有组件缺能力时优先扩展（加 props / 变体）；确需新建组件的，放入约定目录并在 `docs/组件复用规则.md` 登记后才能使用。
- 弹窗按场景选型：普通表单 → `Dialog`；危险确认 → `ConfirmDialog`；单行输入 → `PromptDialog`；可动态新增表单项 → `DynamicFormDialog`；侧滑详情 → `Sheet`。禁止 `window.confirm / alert / prompt`。
