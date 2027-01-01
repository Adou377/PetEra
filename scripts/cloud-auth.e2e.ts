// 云端账号体系、多老板邀请与多门店端到端验证（真实临时 SQLite 库）。
// 跑法：npm test（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "petera-cloud-auth-"));
  const dbPath = join(dir, "test.db").replace(/\\/g, "/");
  const sql = execSync(
    `npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`,
    { encoding: "utf-8" }
  )
    .split("\n")
    .filter((l) => !l.startsWith("◇") && !l.startsWith("Loaded Prisma config"))
    .join("\n");
  const sqlPath = join(dir, "schema.sql");
  writeFileSync(sqlPath, sql, "utf-8");
  execSync(`npx prisma db execute --file "${sqlPath}"`, {
    encoding: "utf-8",
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
  });

  // 本地开发短信 mock 三重护栏
  process.env.DATABASE_URL = `file:${dbPath}`;
  (process.env as Record<string, string>).NODE_ENV = "development";
  process.env.SMS_PROVIDER = "local-mock";
  process.env.ALLOW_SMS_MOCK = "true";

  const { initRuntime, getPrisma } = await import("../electron/backend/runtime");
  initRuntime({ database: { url: process.env.DATABASE_URL } });
  const cloud = await import("../electron/backend/cloud-auth");
  const members = await import("../electron/backend/store-members");
  const auditLog = await import("../electron/backend/audit-log");
  const authService = await import("../electron/backend/auth-service");
  const { assertSmsConfig, isMockSmsEnabled, pnvsTemplateForPurpose } = await import("../src/lib/sms-code");
  const db = getPrisma();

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
  const ctx = (token: string, storeId: string | null, userId: string | null) => ({
    userId,
    storeId,
    mode: "CLOUD" as const,
    token,
  });

  await check("D-11 模板路由：未注册 100001 / 已注册 100004 / 重置密码 100003", () => {
    assert.equal(pnvsTemplateForPurpose("INVITE_ACCEPT", false), "100001");
    assert.equal(pnvsTemplateForPurpose("INVITE_ACCEPT", true), "100004");
    assert.equal(pnvsTemplateForPurpose("RESET_PASSWORD", true), "100003");
  });

  await check("local-mock 三重护栏与启动期 fail-fast", () => {
    assert.equal(isMockSmsEnabled(), true);
    assert.doesNotThrow(() => assertSmsConfig());
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    assert.throws(() => assertSmsConfig(), /生产环境禁止/);
    (process.env as Record<string, string>).NODE_ENV = prev;
  });

  // --- FR-01 注册 ---
  const phoneA = "13800001001";
  await check("注册发送验证码返回 devCode（仅 mock）", async () => {
    const r = await cloud.sendCloudSmsCode({ phone: phoneA, purpose: "REGISTER" });
    assert.equal(r.ok, true);
    assert.match(r.ok ? r.devCode ?? "" : "", /^\d{6}$/);
  });

  await check("60 秒内重复发送被频控拒绝", async () => {
    const r = await cloud.sendCloudSmsCode({ phone: phoneA, purpose: "REGISTER" });
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.error, /频繁/);
  });

  const codeA = await db.smsCode.findFirst({ where: { phone: phoneA, purpose: "REGISTER" }, orderBy: { createdAt: "desc" } });
  // 从 mock 控制台无法取码，测试用验证码哈希反查：直接生成一个已知验证码写入（等效 mock 发送）
  async function issueKnownCode(phone: string, purpose: "REGISTER" | "INVITE_ACCEPT" | "RESET_PASSWORD", invitationId?: string): Promise<string> {
    const now = new Date();
    await db.smsCode.updateMany({ where: { phone, purpose, consumedAt: null }, data: { consumedAt: now } });
    const crypto = await import("node:crypto");
    const code = "123456";
    const hash = crypto
      .createHash("sha256")
      .update(`petera-sms:${code}:${process.env.BETTER_AUTH_SECRET ?? "dev"}`)
      .digest("hex");
    await db.smsCode.create({
      data: {
        phone,
        codeHash: hash,
        purpose,
        expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
        provider: "local-mock",
        requestId: `test-${crypto.randomUUID()}`,
        invitationId: invitationId ?? null,
      },
    });
    return code;
  }
  void codeA;

  await check("FR-01 注册单事务建 User+Store+StoreMember+Account+Session+StoreSettings", async () => {
    const code = await issueKnownCode(phoneA, "REGISTER");
    const r = await cloud.cloudRegister({
      phone: phoneA,
      code,
      password: "Pass1234",
      name: "老板A",
      storeName: "门店A",
      agreement: true,
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.user.storeId, r.user.stores[0]?.id);
    assert.equal(r.user.mode, "CLOUD");
    const userCount = await db.user.count({ where: { phone: phoneA } });
    const storeCount = await db.store.count({ where: { name: "门店A" } });
    const member = await db.storeMember.findFirst({ where: { userId: r.user.id, storeId: r.user.storeId } });
    const account = await db.account.findFirst({ where: { userId: r.user.id } });
    const session = await db.session.findUnique({ where: { token: r.token } });
    const settings = await db.storeSettings.findUnique({ where: { storeId: r.user.storeId } });
    assert.equal(userCount, 1);
    assert.equal(storeCount, 1);
    assert.equal(member?.role, "OWNER");
    assert.ok(account?.password);
    assert.equal(session?.storeId, r.user.storeId);
    assert.equal(settings?.storeName, "门店A");
  });

  await check("FR-01 验证码一次性消费，重复提交被拒", async () => {
    const r = await cloud.cloudRegister({
      phone: phoneA,
      code: "123456",
      password: "Pass1234",
      name: "老板A",
      storeName: "门店A",
      agreement: true,
    });
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.error, /过期|已注册/);
  });

  await check("FR-01 已注册手机号再次注册提示「该手机号已注册，请直接登录」且零孤儿", async () => {
    await issueKnownCode(phoneA, "REGISTER");
    const before = await db.user.count();
    const r = await cloud.cloudRegister({
      phone: phoneA,
      code: "123456",
      password: "Pass1234",
      name: "重复",
      storeName: "重复店",
      agreement: true,
    });
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.error, /已注册/);
    assert.equal(await db.user.count(), before);
  });

  await check("FR-01 协议未勾选 / 密码不符合规则被拒", async () => {
    const r1 = await cloud.cloudRegister({
      phone: "13800001002", code: "123456", password: "Pass1234", name: "B", storeName: "B店", agreement: false,
    });
    assert.equal(r1.ok, false);
    const r2 = await cloud.cloudRegister({
      phone: "13800001002", code: "123456", password: "weak", name: "B", storeName: "B店", agreement: true,
    });
    assert.equal(r2.ok, false);
  });

  const signInA = await cloud.cloudSignIn({ account: phoneA, password: "Pass1234" });
  assert.equal(signInA.ok, true);
  if (!signInA.ok) throw new Error("登录 A 失败");
  const tokenA = signInA.token;
  const storeA = signInA.user.storeId;
  const userA = signInA.user.id;

  await check("FR-02 会话校验通过且 ctx 注入 storeId", async () => {
    const s = await cloud.cloudGetSession(tokenA);
    assert.equal(s.ok, true);
    const verified = await authService.verifyToken(tokenA);
    assert.equal(verified?.storeId, storeA);
    assert.equal(verified?.mode, "CLOUD");
  });

  await check("FR-04 最后一名 OWNER 禁止移除", async () => {
    const r = await members.removeMember({ userId: userA }, ctx(tokenA, storeA, userA));
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.error, /至少保留一名老板/);
  });

  // --- FR-03 多老板邀请 ---
  const phoneB = "13800002001";
  await check("FR-03 创建邀请（30 天有效、同店同手机号不可重复）", async () => {
    const r = await members.createInvitation({ phone: phoneB, name: "老板B" }, ctx(tokenA, storeA, userA));
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const dup = await members.createInvitation({ phone: phoneB }, ctx(tokenA, storeA, userA));
    assert.equal(dup.ok, false);
    assert.match(dup.ok ? "" : dup.error, /已有有效邀请/);
    const preview = await members.getInvitationPreview({ inviteKey: r.inviteKey }, ctx("", null, null));
    assert.equal(preview.ok, true);
    if (preview.ok) {
      assert.equal(preview.status, "VALID");
      assert.equal(preview.userExists, false);
      assert.equal(preview.phoneMasked, "138****2001");
    }
  });

  const invB = await db.storeInvitation.findFirst({ where: { phone: phoneB } });
  assert.ok(invB);
  const inviteKeyB = invB.inviteKey;

  await check("FR-03 激活手机号与邀请手机号不一致被拒", async () => {
    await members.sendInvitationSmsCode({ inviteKey: inviteKeyB, phone: "13800009999" });
    const r = await members.acceptInvitation(
      { inviteKey: inviteKeyB, phone: "13800009999", code: "123456", name: "冒领", password: "Pass1234" },
      ctx("", null, null)
    );
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.error, /请使用收到邀请的手机号/);
  });

  await check("FR-03 未注册受邀人一步建 User + OWNER 成员关系", async () => {
    await issueKnownCode(phoneB, "INVITE_ACCEPT", invB.id);
    const r = await members.acceptInvitation(
      { inviteKey: inviteKeyB, phone: phoneB, code: "123456", name: "老板B", password: "Pass1234" },
      ctx("", null, null)
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.user.storeId, storeA);
    const member = await db.storeMember.findUnique({
      where: { storeId_userId: { storeId: storeA, userId: r.user.id } },
    });
    assert.equal(member?.role, "OWNER");
  });

  const signInB = await cloud.cloudSignIn({ account: phoneB, password: "Pass1234" });
  assert.equal(signInB.ok, true);
  if (!signInB.ok) throw new Error("登录 B 失败");
  const tokenB = signInB.token;
  const userB = signInB.user.id;

  await check("FR-03 多老板看到相同门店数据（同一 storeId）", async () => {
    assert.equal(signInB.user.storeId, storeA);
    const s = await cloud.cloudGetSession(tokenB);
    assert.equal(s.ok, true);
    if (s.ok) assert.equal(s.user.storeId, storeA);
  });

  // --- FR-05 新建门店与多店切换 ---
  await check("FR-05 新建门店后一人拥有两条 OWNER 关系，两店数据隔离", async () => {
    const r = await members.createStore({ name: "门店B" }, ctx(tokenB, storeA, userB));
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.notEqual(r.user.storeId, storeA);
    assert.equal(r.user.stores.length, 2);
    const settings = await db.storeSettings.findUnique({ where: { storeId: r.user.storeId } });
    assert.equal(settings?.storeName, "门店B");
  });

  const storeB = (await db.store.findFirst({ where: { name: "门店B" } }))!.id;

  await check("FR-02 多店登录需选店，临时令牌禁止访问业务数据", async () => {
    const r = await cloud.cloudSignIn({ account: phoneB, password: "Pass1234" });
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.needStoreSelect, true);
    assert.equal(r.stores?.length, 2);
    const tempToken = r.token ?? "";
    assert.equal(await authService.verifyToken(tempToken), null);
    const s = await cloud.cloudGetSession(tempToken);
    assert.equal(s.ok, false);
    const selected = await cloud.cloudSelectStore({ token: tempToken, storeId: storeB });
    assert.equal(selected.ok, true);
    if (selected.ok) assert.equal(selected.user.storeId, storeB);
  });

  await check("FR-05 切换门店重签会话并写 AuditLog", async () => {
    const r = await members.switchStore({ storeId: storeA }, ctx(tokenB, storeB, userB));
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.user.storeId, storeA);
    const old = await db.session.findUnique({ where: { token: tokenB } });
    assert.equal(old, null);
    const logs = await db.auditLog.count({ where: { storeId: storeA, action: "STORE_SWITCH" } });
    assert.equal(logs, 1);
  });

  await check("FR-04 移除成员：本店会话立即失效，其他门店 OWNER 权限不受影响", async () => {
    const r = await members.removeMember({ userId: userB }, ctx(tokenA, storeA, userA));
    assert.equal(r.ok, true);
    const sA = await cloud.cloudGetSession(tokenB);
    assert.equal(sA.ok, false);
    const memberships = await db.storeMember.findMany({ where: { userId: userB } });
    assert.equal(memberships.filter((m) => m.status === "ACTIVE").length, 1);
    assert.equal(memberships.find((m) => m.storeId === storeA)?.status, "REMOVED");
    assert.equal(memberships.find((m) => m.storeId === storeB)?.status, "ACTIVE");
    const loginB2 = await cloud.cloudSignIn({ account: phoneB, password: "Pass1234" });
    assert.equal(loginB2.ok, true);
    if (loginB2.ok) assert.equal(loginB2.user.storeId, storeB);
  });

  await check("FR-02 停用账号返回「账号已停用」且不签发会话", async () => {
    await db.user.update({ where: { id: userB }, data: { active: false } });
    const r = await cloud.cloudSignIn({ account: phoneB, password: "Pass1234" });
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.error, /账号已停用/);
    await db.user.update({ where: { id: userB }, data: { active: true } });
  });

  await check("D-09 云端短信重置密码并吊销全部会话", async () => {
    await issueKnownCode(phoneA, "RESET_PASSWORD");
    const r = await cloud.cloudResetPassword({
      account: phoneA,
      code: "123456",
      newPassword: "NewPass1234",
      confirmPassword: "NewPass1234",
    });
    assert.equal(r.ok, true);
    assert.equal(await db.session.count({ where: { userId: userA } }), 0);
    const login = await cloud.cloudSignIn({ account: phoneA, password: "NewPass1234" });
    assert.equal(login.ok, true);
  });

  // --- 审计日志查看（系统设置 · 门店与账号） ---
  await check("审计日志：按门店隔离、手机号脱敏、不回显邀请密钥、支持关键词筛选", async () => {
    const created = await members.createInvitation(
      { phone: "13800001776", name: "审计测试" },
      ctx("t", storeA, userA)
    );
    assert.equal(created.ok, true);
    const inviteKey = created.ok ? created.inviteKey : "";

    const res = await auditLog.listAuditLogs(
      { days: 7, keyword: "创建邀请", take: 50 },
      ctx("t", storeA, userA)
    );
    assert.ok(res.total >= 1);
    const row = res.logs.find((log) => log.action === "INVITATION_CREATE" && log.targetLabel === "138****1776");
    assert.ok(row, "应返回当前门店的邀请记录并脱敏手机号");
    assert.equal(row?.actionLabel, "创建邀请");
    assert.ok(row?.summary && !row.summary.includes(inviteKey), "摘要不得回显邀请密钥");
    assert.equal(JSON.stringify(res).includes(inviteKey), false, "响应不得包含邀请密钥");
    assert.equal(row?.actorName, "老板A");

    const keywordMiss = await auditLog.listAuditLogs(
      { days: 7, keyword: "不存在的关键字" },
      ctx("t", storeA, userA)
    );
    assert.equal(keywordMiss.total, 0);
    assert.equal(keywordMiss.logs.length, 0);

    const otherStore = await db.store.create({ data: { name: "隔离门店", status: "ACTIVE" } });
    const isolated = await auditLog.listAuditLogs({ days: 7 }, ctx("t", otherStore.id, userA));
    assert.equal(isolated.total, 0, "不得读取其他门店的审计记录");

    const paged = await auditLog.listAuditLogs({ days: 7, skip: 0, take: 1 }, ctx("t", storeA, userA));
    assert.equal(paged.logs.length, 1);
    assert.ok(paged.total >= 1);
  });

  // --- 历史数据兼容：单机老账号 phone 为空、username 为手机号 ---
  const bcrypt = (await import("bcryptjs")).default;
  const { placeholderEmail } = await import("../src/lib/account");

  await check("历史账号 phone 为空：登录命中 username 并回填手机号，注册不再误报未注册", async () => {
    const legacyPhone = "13800001999";
    const legacy = await db.user.create({
      data: {
        name: "历史老板",
        email: placeholderEmail(legacyPhone),
        emailVerified: true,
        username: legacyPhone,
        phone: null,
        active: true,
      },
    });
    await db.account.create({
      data: {
        userId: legacy.id,
        providerId: "credential",
        accountId: legacy.id,
        password: await bcrypt.hash("Pass1234", 10),
      },
    });
    const legacyStore = await db.store.create({ data: { name: "历史门店", status: "ACTIVE" } });
    await db.storeMember.create({
      data: {
        storeId: legacyStore.id,
        userId: legacy.id,
        role: "OWNER",
        status: "ACTIVE",
        acceptedAt: new Date(),
      },
    });

    // 注册入口：应明确提示已注册，不能误报未注册
    const code = await issueKnownCode(legacyPhone, "REGISTER");
    const reg = await cloud.cloudRegister({
      phone: legacyPhone,
      code,
      password: "Pass1234",
      name: "历史老板",
      storeName: "重复门店",
      agreement: true,
    });
    assert.equal(reg.ok, false);
    assert.match(reg.ok ? "" : reg.error, /已注册/);

    const login = await cloud.cloudSignIn({ account: legacyPhone, password: "Pass1234" });
    assert.equal(login.ok, true);
    const fixed = await db.user.findUnique({ where: { id: legacy.id } });
    assert.equal(fixed?.phone, legacyPhone);
  });

  await check("历史账号 phone 为空：找回密码按 username 命中并可重置", async () => {
    const legacyPhone = "13800001998";
    const legacy = await db.user.create({
      data: {
        name: "历史老板2",
        email: placeholderEmail(legacyPhone),
        emailVerified: true,
        username: legacyPhone,
        phone: null,
        active: true,
      },
    });
    await db.account.create({
      data: {
        userId: legacy.id,
        providerId: "credential",
        accountId: legacy.id,
        password: await bcrypt.hash("Pass1234", 10),
      },
    });
    const sent = await cloud.cloudRequestPasswordReset(legacyPhone);
    assert.equal(sent.ok, true);
    const devCode = (sent as { devCode?: string }).devCode ?? "";
    assert.match(devCode, /^\d{6}$/);
    const reset = await cloud.cloudResetPassword({
      account: legacyPhone,
      code: devCode,
      newPassword: "NewPass1234",
      confirmPassword: "NewPass1234",
    });
    assert.equal(reset.ok, true);
  });

  console.log(`\n云端账号与多老板邀请端到端验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
