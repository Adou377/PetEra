#!/usr/bin/env node
/**
 * 按钮强制复用门禁（配合 eslint.config.mjs 的 no-restricted-syntax）。
 * 扫描 src 下所有源码，禁止裸 <button> 与 motion.button；
 * 输出 Button 使用量摘要，便于回归核对。
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const ALLOWLIST = new Set([path.join(SRC, "components", "ui", "button.tsx")]);

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const violations = [];
let buttonCount = 0;
let fileCount = 0;

for (const file of walk(SRC)) {
  if (ALLOWLIST.has(file)) continue;
  const content = fs.readFileSync(file, "utf8");
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const lines = content.split(/\r?\n/);
  let fileHasButton = false;

  lines.forEach((line, idx) => {
    if (/<Button\b/.test(line)) {
      buttonCount++;
      fileHasButton = true;
    }
    const trimmed = line.trim();
    if (/^(\/\/|\/\*|\{\/\*|\*)/.test(trimmed)) return;
    if (/<button\b|<motion\.button\b/.test(line)) {
      violations.push(`${rel}:${idx + 1}: ${trimmed}`);
    }
  });
  if (fileHasButton) fileCount++;

  // 伪按钮：<label> 包裹文件选择器（应改 Button 触发隐藏 input）
  const lineOf = (idx) => content.slice(0, idx).split(/\r?\n/).length;
  const fakeFileLabel = /<label\b[^>]*>[\s\S]{0,600}?type="file"[\s\S]{0,300}?<\/label>/g;
  let fm;
  while ((fm = fakeFileLabel.exec(content))) {
    violations.push(
      `${rel}:${lineOf(fm.index)}: <label> 包裹 type="file" 伪装按钮（请改用 Button + 隐藏 input）`
    );
  }
}

if (violations.length > 0) {
  console.error(
    `[lint:button] 发现 ${violations.length} 处未复用 Button 的伪按钮 / 裸按钮，请改用 @/components/ui/button：`
  );
  for (const v of violations) console.error("  " + v);
  process.exit(1);
}

console.log(
  `[lint:button] PASS · 裸按钮 0 处；<Button> ${buttonCount} 处 / ${fileCount} 个文件`
);
