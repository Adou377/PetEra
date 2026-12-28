// 备份 schema 版本兼容判断单测（纯函数，tsx 直跑）。
//
// 跑法：npx tsx scripts/schema-version.test.ts
//
// 验证目标（P1-10）：
//   1) 备份文件名能带出 schema 版本，解析不出时返回 null（老备份）
//   2) 备份版本 > 当前版本 → 拒绝恢复（当前代码读不了那份数据）
//   3) 备份版本 < 当前版本 → 可恢复（启动时自动补跑 migration）
//   4) 版本未知 → 按兼容处理

import {
  backupFileName,
  backupVersionOf,
  compareBackupVersion,
} from "@/lib/db/schema-version";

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

function eq<T>(actual: T, expected: T, label = ""): void {
  if (actual !== expected) {
    throw new Error(`${label} 期望 ${String(expected)}，实际 ${String(actual)}`);
  }
}

console.log("— 文件名与版本解析 —");
check("生成的备份文件名带版本段", () => {
  const name = backupFileName("pre-restore-", "20261228-120000-000", "20261228160000");
  eq(name, "petera-pre-restore-20261228-120000-000-v20261228160000.db", "文件名");
});
check("版本未知时写 unknown", () => {
  const name = backupFileName("", "20261228-120000-000", null);
  eq(name, "petera-20261228-120000-000-vunknown.db", "文件名");
});
check("能从文件名解析出版本", () => {
  eq(
    backupVersionOf("petera-20261228-120000-000-v20261228160000.db"),
    "20261228160000",
    "版本",
  );
});
check("老备份（无版本段）解析为 null", () => {
  eq(backupVersionOf("petera-20261228-120000-000.db"), null, "版本");
});
check("unknown 版本段解析为 null（按未知处理）", () => {
  eq(backupVersionOf("petera-20261228-120000-000-vunknown.db"), null, "版本");
});

console.log("— 版本关系 —");
check("备份版本更新 → newer（必须拒绝恢复）", () => {
  eq(
    compareBackupVersion("20261228170000", "20261228160000"),
    "newer",
    "关系",
  );
});
check("备份版本更旧 → older（可恢复，启动时自动升级）", () => {
  eq(
    compareBackupVersion("20261220120000", "20261228160000"),
    "older",
    "关系",
  );
});
check("版本相同 → same", () => {
  eq(
    compareBackupVersion("20261228160000", "20261228160000"),
    "same",
    "关系",
  );
});
check("任一侧未知 → unknown（按兼容处理）", () => {
  eq(compareBackupVersion(null, "20261228160000"), "unknown", "关系");
  eq(compareBackupVersion("20261228160000", null), "unknown", "关系");
  eq(compareBackupVersion(null, null), "unknown", "关系");
});
check("版本号定长 14 位，字典序即数值序", () => {
  eq("20261228160000".length, 14, "长度");
  eq("20261228160000" > "20261228150000", true, "比较");
});

console.log(`\n备份版本兼容单测：${passed} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  console.log("\n失败用例：");
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log("全部通过 ✓\n");
