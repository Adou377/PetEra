// cn 类名合并单测（纯函数，tsx 直跑）。
//
// 跑法：npx tsx scripts/cn-merge.test.ts
//
// 验证目标：globals.css 的自定义字号类（text-caption / text-label / text-body / text-title / text-display）
// 必须被 tailwind-merge 识别为 font-size；否则 cn 会把排在它们前面的颜色类（如 variant="link" 的
// text-primary-ink）当成冲突的文字颜色类裁掉，链接按钮退化成继承的灰字。

import { cn } from "@/lib/utils";

let passed = 0;
const failures: string[] = [];

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}

check("字号类不吞掉前置主题色类", () => {
  const out = cn("text-primary-ink underline-offset-4 hover:underline", "h-auto px-0 text-caption font-medium");
  if (!out.includes("text-primary-ink")) throw new Error(`主题色被裁掉：${out}`);
  if (!out.includes("text-caption")) throw new Error(`字号类丢失：${out}`);
});

check("variant=link 基础色与 text-caption 共存", () => {
  const out = cn("text-primary-ink", "text-caption");
  if (!out.includes("text-primary-ink") || !out.includes("text-caption")) {
    throw new Error(`合并结果不完整：${out}`);
  }
});

check("自定义字号类之间仍按后者覆盖", () => {
  const out = cn("text-caption", "text-body");
  if (out.includes("text-caption") || !out.includes("text-body")) {
    throw new Error(`字号覆盖失效：${out}`);
  }
});

check("字号类不再与文字颜色类互相覆盖", () => {
  const out = cn("text-muted-foreground text-caption");
  if (!out.includes("text-muted-foreground") || !out.includes("text-caption")) {
    throw new Error(`颜色或字号丢失：${out}`);
  }
});

console.log(`\ncn 类名合并单测：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  console.log("\n失败用例：");
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log("全部通过 ✓\n");
