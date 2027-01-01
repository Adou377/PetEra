#!/usr/bin/env node
/**
 * 跳转链接门禁（防止两类问题回归）：
 *   1) 点击下沉反馈缺失：保留 <Link> 语义的句内文字链接 / 导航链接必须挂 `.petera-link`
 *      （与 .petera-button 同一套按压参数；Button 渲染的链接由 Button 自带，不在此列）。
 *   2) 主题色缺失：句内文字链接统一走 TextLink（主题色 + 下划线 + 按压反馈），
 *      裸 <Link> 除导航项（侧边栏 / 设置子导航）外必须显式带主题色 `text-primary-ink`。
 *
 * 允许的裸 <Link> 情况：
 *   - `<Button ... render={<Link ... />}>`（由 Button 负责交互）
 *   - TextLink 内部实现（src/components/ui/text-link.tsx）
 *   - 侧边栏 / 设置子导航（导航项，激活态才用主题色，但必须挂 .petera-link）
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const GLOBALS_CSS = path.join(SRC, "app", "globals.css");

/** 组件内部实现：TextLink 内部对 <Link> 的封装 */
const IMPL_ALLOWLIST = new Set([path.join(SRC, "components", "ui", "text-link.tsx")]);
/** 导航项：允许非激活态用 muted-foreground（不做主题色强制） */
const NAV_ALLOWLIST = new Set([
  path.join(SRC, "components", "layout", "sidebar.tsx"),
  path.join(SRC, "components", "settings", "settings-shell.tsx"),
]);

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.tsx$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** 从 content[idx] 的 `<Tag` 开始，返回该开标签结束下标（`>` 且不在 {} 内） */
function findTagEnd(content, start) {
  let depth = 0;
  for (let i = start; i < content.length; i++) {
    const ch = content[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === ">" && depth === 0) return i + 1;
  }
  return -1;
}

/** 扫描所有 `<Link ...>` 开标签（排除 `<Link2` 等相似组件名） */
function scanLinkTags(content) {
  const tags = [];
  const re = /<Link\b/g;
  let m;
  while ((m = re.exec(content))) {
    const start = m.index;
    const end = findTagEnd(content, start);
    if (end < 0) continue;
    tags.push({ start, end, text: content.slice(start, end) });
    re.lastIndex = end;
  }
  return tags;
}

const violations = [];
let rawLinkCount = 0;
let fileCount = 0;

const css = fs.existsSync(GLOBALS_CSS) ? fs.readFileSync(GLOBALS_CSS, "utf8") : "";
if (!/\.petera-link\s*:active/.test(css)) {
  violations.push("src/app/globals.css: 缺少 .petera-link:active 按压反馈实现");
}

for (const file of walk(SRC)) {
  if (IMPL_ALLOWLIST.has(file)) continue;
  const content = fs.readFileSync(file, "utf8");
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const lineOf = (idx) => content.slice(0, idx).split(/\r?\n/).length;
  let fileHasRawLink = false;

  for (const tag of scanLinkTags(content)) {
    const before = content.slice(Math.max(0, tag.start - 24), tag.start);
    // <Button render={<Link .../>}> 由 Button 接管交互与按压反馈
    if (/render=\{\s*$/.test(before)) continue;
    rawLinkCount++;
    fileHasRawLink = true;

    if (!/\bpetera-link\b/.test(tag.text)) {
      violations.push(
        `${rel}:${lineOf(tag.start)}: <Link> 缺少按压反馈——句内文字链接请改用 @/components/ui/text-link 的 TextLink，导航链接请加 petera-link 类`
      );
    }
    if (!NAV_ALLOWLIST.has(file) && !/\btext-primary-ink\b/.test(tag.text)) {
      violations.push(
        `${rel}:${lineOf(tag.start)}: <Link> 未使用主题色——句内文字链接请改用 TextLink（主题色 + 下划线 + 按压反馈）`
      );
    }
  }
  if (fileHasRawLink) fileCount++;
}

if (violations.length > 0) {
  console.error(`[lint:link] 发现 ${violations.length} 处跳转链接缺少主题色或按压下沉反馈：`);
  for (const v of violations) console.error("  " + v);
  process.exit(1);
}

console.log(
  `[lint:link] PASS · 裸 <Link> ${rawLinkCount} 处 / ${fileCount} 个文件（均已挂主题色与 petera-link 按压反馈）`
);
