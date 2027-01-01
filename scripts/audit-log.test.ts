// 审计日志展示口径单测：动作中文名、手机号脱敏、摘要生成且绝不回显邀请密钥。
// 跑法：npm run test:unit（或 npx tsx scripts/audit-log.test.ts）
import {
  auditActionLabel,
  auditSummary,
  lossAlertKindLabel,
  maskAuditPhone,
} from "@/lib/audit-log";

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

function eq<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}

console.log("\n审计日志展示口径");

check("已知动作返回中文名，未知动作回退原始代码", () => {
  eq(auditActionLabel("INVITATION_CREATE"), "创建邀请", "INVITATION_CREATE");
  eq(auditActionLabel("MEMBER_REMOVE"), "移除成员", "MEMBER_REMOVE");
  eq(auditActionLabel("DATA_DELETE"), "删除门店数据", "DATA_DELETE");
  eq(auditActionLabel("LOSS_ALERT"), "资损告警", "LOSS_ALERT");
  eq(auditActionLabel("UNKNOWN_ACTION"), "UNKNOWN_ACTION", "未知动作");
});

check("手机号脱敏仅处理 11 位数字", () => {
  eq(maskAuditPhone("13800001234"), "138****1234", "11 位手机号");
  eq(maskAuditPhone("12345"), "12345", "非 11 位保持原样");
  eq(maskAuditPhone("not-a-phone"), "not-a-phone", "非数字保持原样");
});

check("资损类型映射中文，未知类型回退原值", () => {
  eq(lossAlertKindLabel("RECONCILIATION_DIFF"), "对账差异", "对账差异");
  eq(lossAlertKindLabel("OTHER"), "OTHER", "未知类型");
});

check("邀请类摘要不回显 inviteKey", () => {
  const secret = "a1b2c3d4e5f6";
  const summary = auditSummary("INVITATION_CREATE", { inviteKey: secret });
  if (!summary) throw new Error("应有摘要");
  if (summary.includes(secret)) throw new Error("摘要泄露了 inviteKey");
  if (auditSummary("INVITATION_ACCEPT", { inviteKey: secret })?.includes(secret)) {
    throw new Error("接受邀请摘要泄露了 inviteKey");
  }
  if (auditSummary("INVITATION_REVOKE", { inviteKey: secret })?.includes(secret)) {
    throw new Error("撤销邀请摘要泄露了 inviteKey");
  }
});

check("数据导出 / 删除 / 新建门店 / 本机导入摘要", () => {
  eq(auditSummary("DATA_EXPORT", { tables: 35 }), "导出 35 张业务表", "DATA_EXPORT");
  eq(
    auditSummary("DATA_DELETE", { storeName: "宠纪测试店" }),
    "删除门店「宠纪测试店」全部业务数据",
    "DATA_DELETE"
  );
  eq(auditSummary("STORE_CREATE", { name: "新店" }), "创建门店「新店」", "STORE_CREATE");
  eq(
    auditSummary("LOCAL_IMPORT", {
      localStoreName: "本机店",
      tables: [{ table: "Member", rows: 3 }],
    }),
    "导入本机数据（来源「本机店」，1 张表）",
    "LOCAL_IMPORT"
  );
  eq(auditSummary("LOSS_ALERT", { detail: "库存批次数量与商品库存不一致" }), "库存批次数量与商品库存不一致", "LOSS_ALERT");
});

check("详情缺失或 JSON 字符串可安全解析；未知动作不透传 detail", () => {
  eq(
    auditSummary("MEMBER_REMOVE", null),
    "移除共管老板并吊销其本店会话",
    "detail 为 null 的已知动作"
  );
  eq(
    auditSummary("DATA_EXPORT", '{"tables":12}'),
    "导出 12 张业务表",
    "detail 为 JSON 字符串"
  );
  eq(auditSummary("UNKNOWN", { secret: "x" }), null, "未知动作不生成摘要");
  eq(auditSummary("DATA_EXPORT", "not-json"), "导出本店业务数据", "非法 JSON 字符串兜底");
});

console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
if (failures.length > 0) {
  for (const f of failures) console.error(`\n${f}`);
  process.exit(1);
}
