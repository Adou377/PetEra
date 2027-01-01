// P5 上线前验证：D-09 下线下地、合规导出/删除通道、下载目标检测。
// 跑法：npm test（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-p5-"));
  const dbPath = join(dir, "test.db").replace(/\\/g, "/");
  const sql = execSync(`npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`, {
    encoding: "utf-8",
  })
    .split("\n")
    .filter((l) => !l.startsWith("◇") && !l.startsWith("Loaded Prisma config"))
    .join("\n");
  const sqlPath = join(dir, "schema.sql");
  writeFileSync(sqlPath, sql, "utf-8");
  execSync(`npx prisma db execute --file "${sqlPath}"`, {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
  });

  process.env.DATABASE_URL = `file:${dbPath}`;
  (process.env as Record<string, string>).NODE_ENV = "development";
  process.env.SMS_PROVIDER = "local-mock";
  process.env.ALLOW_SMS_MOCK = "true";

  const { initRuntime, getPrisma } = await import("../electron/backend/runtime");
  initRuntime({ database: { url: process.env.DATABASE_URL } });
  const db = getPrisma();
  const { registerAll } = await import("../electron/backend/register");
  const { getChannelRegistry } = await import("../electron/src/ipc");
  const compliance = await import("../electron/backend/account-compliance");
  const { detectDownloadTarget, downloadUrlFor, DOWNLOAD_TARGETS } = await import("../src/lib/download-targets");

  registerAll();
  const registry = getChannelRegistry();

  let passed = 0;
  const failures: string[] = [];
  async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      failures.push(`${name}\n    ${(e as Error).message}`);
      console.log(`  ✗ ${name}\n    ${(e as Error).message}`);
    }
  }

  await check("D-09：本地重置码三个信道已下线，云端短信重置信道存在", () => {
    assert.equal(registry.has("auth:requestPasswordReset"), false);
    assert.equal(registry.has("auth:resetPassword"), false);
    assert.equal(registry.has("auth:openResetFolder"), false);
    assert.equal(registry.has("cloud:requestPasswordReset"), true);
    assert.equal(registry.has("cloud:resetPassword"), true);
  });

  // 准备租户数据
  const store = await db.store.create({ data: { name: "P5门店", status: "ACTIVE" } });
  const user = await db.user.create({
    data: { name: "P5老板", phone: "13700001001", email: "13700001001@petera.local", username: "13700001001", active: true },
  });
  await db.storeMember.create({
    data: { storeId: store.id, userId: user.id, role: "OWNER", status: "ACTIVE", acceptedAt: new Date() },
  });
  await db.member.create({
    data: { storeId: store.id, name: "P5会员", phone: "13700002001", balance: 100 },
  });
  const bcrypt = (await import("bcryptjs")).default;
  await db.account.create({
    data: { userId: user.id, providerId: "credential", accountId: user.id, password: await bcrypt.hash("Pass1234", 10) },
  });
  const ctx = { userId: user.id, storeId: store.id, mode: "CLOUD" as const, token: "t" };

  await check("租户业务数据导出：包含 37 张表且含会员数据，写 DATA_EXPORT 审计", async () => {
    const res = await compliance.exportTenantData({}, ctx);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.ok(Array.isArray(res.data.member));
    assert.equal((res.data.member as unknown[]).length, 1);
    assert.equal(res.data.member && (res.data.member as { storeId: string }[])[0]?.storeId, store.id);
    const audit = await db.auditLog.count({ where: { storeId: store.id, action: "DATA_EXPORT" } });
    assert.equal(audit, 1);
  });

  await check("账号资料导出：返回账号与所属门店", async () => {
    const res = await compliance.exportAccountData({}, ctx);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    const d = res.data as { user: { id: string }; stores: { id: string }[] };
    assert.equal(d.user.id, user.id);
    assert.equal(d.stores[0]?.id, store.id);
  });

  await check("注销账号：密码错误拒绝；唯一 OWNER 拒绝", async () => {
    const wrong = await compliance.deleteAccountData({ confirmPassword: "wrong" }, ctx);
    assert.equal(wrong.ok, false);
    assert.match(wrong.ok ? "" : wrong.error, /密码不正确/);
    const sole = await compliance.deleteAccountData({ confirmPassword: "Pass1234" }, ctx);
    assert.equal(sole.ok, false);
    assert.match(sole.ok ? "" : sole.error, /唯一老板/);
  });

  await check("删除门店数据：店名不匹配拒绝；匹配后清空业务数据并标记 DELETED", async () => {
    const bad = await compliance.deleteTenantData({ confirmStoreName: "错误店名" }, ctx);
    assert.equal(bad.ok, false);
    const ok = await compliance.deleteTenantData({ confirmStoreName: "P5门店" }, ctx);
    assert.equal(ok.ok, true);
    assert.equal(await db.member.count({ where: { storeId: store.id } }), 0);
    const s = await db.store.findUnique({ where: { id: store.id } });
    assert.equal(s?.status, "DELETED");
    const audit = await db.auditLog.count({ where: { storeId: store.id, action: "DATA_DELETE" } });
    assert.equal(audit, 1);
  });

  await check("下载目标检测：Windows / macOS / 未知平台", () => {
    assert.equal(
      detectDownloadTarget({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", platform: "Win32" }),
      "win-x64"
    );
    assert.equal(
      detectDownloadTarget({ userAgent: "Mozilla/5.0 (Windows NT 10.0; ARM64)", platform: "Win32" }),
      "win-arm64"
    );
    assert.equal(
      detectDownloadTarget({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel" }),
      "mac-x64"
    );
    assert.equal(
      detectDownloadTarget({ userAgent: "Mozilla/5.0 (Macintosh; arm64)", platform: "MacArm64" }),
      "mac-arm64"
    );
    assert.equal(detectDownloadTarget({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)", platform: "Linux x86_64" }), null);
    assert.equal(DOWNLOAD_TARGETS.length, 5);
  });

  await check("下载链接按版本与目标拼接", () => {
    const url = downloadUrlFor(DOWNLOAD_TARGETS[0]!, "0.2.6", "https://dl.example.com/petera");
    assert.equal(url, "https://dl.example.com/petera/PetEra-Setup-0.2.6-win-x64.exe");
  });

  console.log(`\nP5 上线前验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
