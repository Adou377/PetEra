// 跨租户隔离端到端验证（真实临时 SQLite 库 + tenantScopedPrisma + 请求级上下文）。
// 跑法：npm test（NODE_OPTIONS 由 run-tests.cjs 注入）
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "../src/generated/prisma/client";
import { runWithRequestContext } from "../src/lib/request-context";
import { tenantScopedPrisma } from "../src/lib/tenant-db";

const dir = mkdtempSync(join(tmpdir(), "petera-tenant-"));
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

const raw = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${dbPath}` }) });
// 联网版严格客户端：无会话上下文必须抛错，绝不回退 local-store
const db = tenantScopedPrisma(raw, { requireContext: true });
// 单机版兼容客户端：无上下文绑定 local-store
const localDb = tenantScopedPrisma(raw);

let passed = 0;
const failures: string[] = [];
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}\n    ${(e as Error).message}`);
    console.log(`  ✗ ${name}`);
  }
}

async function main() {
  const s1 = { userId: "u1", storeId: "s1", mode: "CLOUD" as const };
  const s2 = { userId: "u2", storeId: "s2", mode: "CLOUD" as const };

  // 1. CLOUD 模式缺上下文必须抛错，禁止回退 local-store
  await check("CLOUD 模式无上下文：requireStoreId 抛错，不回退默认租户", () => {
    assert.throws(() => db.member.findMany(), /缺少租户上下文/);
  });

  await check("StoreSettings 每租户单例：id:1 寻址改按 storeId，多租户不串且 upsert 不冲突", async () => {
    await raw.storeSettings.create({ data: { id: 1, storeId: "s1", storeName: "一号店" } });
    await raw.storeSettings.create({ data: { storeId: "s2", storeName: "二号店" } });
    const foundB = await runWithRequestContext(s2, () =>
      db.storeSettings.findUnique({ where: { id: 1 } })
    );
    assert.equal(foundB?.storeId, "s2");
    assert.equal(foundB?.storeName, "二号店");
    // 租户 B 用单机写法 upsert（where id:1 + create 带 id:1）不得改到租户 A、也不得主键冲突
    await runWithRequestContext(s2, () =>
      db.storeSettings.upsert({
        where: { id: 1 },
        update: { storeName: "二号店改" },
        create: { id: 1, storeName: "二号店改" },
      })
    );
    const a = await raw.storeSettings.findFirst({ where: { storeId: "s1" } });
    const b = await raw.storeSettings.findFirst({ where: { storeId: "s2" } });
    assert.equal(a?.storeName, "一号店");
    assert.equal(b?.storeName, "二号店改");
    // 租户 C 无设置行：首次 upsert 自动建行，剥离显式 id:1 避免主键冲突
    const s3 = { userId: "u3", storeId: "s3", mode: "CLOUD" as const };
    await runWithRequestContext(s3, () =>
      db.storeSettings.upsert({
        where: { id: 1 },
        update: { storeName: "三号店" },
        create: { id: 1, storeName: "三号店" },
      })
    );
    const c = await raw.storeSettings.findFirst({ where: { storeId: "s3" } });
    assert.equal(c?.storeName, "三号店");
    assert.equal(await raw.storeSettings.count(), 3);
  });

  // 2. 分别在 s1 / s2 写入会员
  const m1 = await runWithRequestContext(s1, () =>
    db.member.create({ data: { name: "S1会员", phone: "13800000001" } })
  );
  const m2 = await runWithRequestContext(s2, () =>
    db.member.create({ data: { name: "S2会员", phone: "13800000002" } })
  );

  await check("写入自动注入会话 storeId", () => {
    assert.equal(m1.storeId, "s1");
    assert.equal(m2.storeId, "s2");
  });

  await check("findMany 仅返回当前租户记录", async () => {
    const list1 = await runWithRequestContext(s1, () => db.member.findMany());
    const list2 = await runWithRequestContext(s2, () => db.member.findMany());
    assert.equal(list1.length, 1);
    assert.equal(list1[0]?.id, m1.id);
    assert.equal(list2.length, 1);
    assert.equal(list2[0]?.id, m2.id);
  });

  await check("findUnique 用他店 ID 返回 null（未找到）", async () => {
    const r = await runWithRequestContext(s1, () =>
      db.member.findUnique({ where: { id: m2.id } })
    );
    assert.equal(r, null);
  });

  await check("伪造 where.storeId 被服务端会话覆盖", async () => {
    const r = await runWithRequestContext(s1, () =>
      db.member.findFirst({ where: { id: m2.id, storeId: "s2" } })
    );
    assert.equal(r, null);
    const list = await runWithRequestContext(s1, () =>
      db.member.findMany({ where: { storeId: "s2" } })
    );
    // 伪造的 s2 被覆盖为 s1：只可能返回 s1 自己的记录，绝不返回 s2 的 m2
    assert.ok(list.every((m) => m.storeId === "s1" && m.id !== m2.id));
  });

  await check("伪造 data.storeId 落库时强制改为会话 storeId", async () => {
    const forged = await runWithRequestContext(s1, () =>
      db.member.create({
        data: { name: "伪造租户", phone: "13800000003", storeId: "s2" },
      })
    );
    assert.equal(forged.storeId, "s1");
    const s2List = await runWithRequestContext(s2, () => db.member.findMany());
    assert.equal(s2List.length, 1);
  });

  await check("跨租户 update / delete 影响 0 行，他店数据不变", async () => {
    const upd = await runWithRequestContext(s1, () =>
      db.member.updateMany({ where: { id: m2.id }, data: { name: "被篡改" } })
    );
    assert.equal(upd.count, 0);
    const del = await runWithRequestContext(s1, () =>
      db.member.deleteMany({ where: { id: m2.id } })
    );
    assert.equal(del.count, 0);
    const still = await runWithRequestContext(s2, () =>
      db.member.findUnique({ where: { id: m2.id } })
    );
    assert.equal(still?.name, "S2会员");
  });

  await check("事务内同样按会话租户隔离", async () => {
    const result = await runWithRequestContext(s1, () =>
      db.$transaction(async (tx) => {
        const list = await tx.member.findMany();
        const created = await tx.member.create({
          data: { name: "事务内会员", phone: "13800000004" },
        });
        return { count: list.length, storeId: created.storeId };
      })
    );
    assert.equal(result.storeId, "s1");
    assert.ok(result.count >= 2);
  });

  await check("复合唯一键 upsert 跨租户不串（CommissionPeriod）", async () => {
    const staff1 = await runWithRequestContext(s1, () =>
      db.staff.create({ data: { name: "员工A", active: true } })
    );
    await runWithRequestContext(s1, () =>
      db.commissionPeriod.create({
        data: { staffId: staff1.id, period: "2026-12", status: "DRAFT", revenue: 0, commission: 0, serviceCount: 0 },
      })
    );
    await check("  s1 查复合唯一键命中", async () => {
      const p = await runWithRequestContext(s1, () =>
        db.commissionPeriod.findUnique({ where: { staffId_period: { staffId: staff1.id, period: "2026-12" } } })
      );
      assert.equal(p?.staffId, staff1.id);
    });
    await check("  s2 查同 staffId_period 返回 null", async () => {
      const p = await runWithRequestContext(s2, () =>
        db.commissionPeriod.findUnique({ where: { staffId_period: { staffId: staff1.id, period: "2026-12" } } })
      );
      assert.equal(p, null);
    });
  });

  await check("并发请求上下文互不串扰", async () => {
    const [a, b] = await Promise.all([
      runWithRequestContext(s1, async () => (await db.member.findMany()).every((m) => m.storeId === "s1")),
      runWithRequestContext(s2, async () => (await db.member.findMany()).every((m) => m.storeId === "s2")),
    ]);
    assert.equal(a, true);
    assert.equal(b, true);
  });

  await check("LOCAL 模式无上下文仍绑定 local-store（单机兼容）", async () => {
    const local = await localDb.member.create({
      data: { name: "本机会员", phone: "13800000009" },
    });
    assert.equal(local.storeId, "local-store");
  });

  await check("P1-1 嵌套写入自动注入子表 storeId", async () => {
    const order = await runWithRequestContext(s1, () =>
      db.order.create({
        data: {
          orderNo: "ORD-NESTED-1",
          totalAmount: 100,
          actualAmount: 100,
          items: {
            create: [
              { kind: "SERVICE", name: "嵌套明细A", unitPrice: 50, subtotal: 50 },
              { kind: "PRODUCT", name: "嵌套明细B", unitPrice: 50, subtotal: 50 },
            ],
          },
        },
        include: { items: true },
      })
    );
    assert.equal(order.storeId, "s1");
    assert.equal(order.items.length, 2);
    // 子表默认值 local-store 必须被会话租户覆盖
    assert.ok(order.items.every((item) => item.storeId === "s1"));
    const s2Items = await runWithRequestContext(s2, () => db.orderItem.findMany({ where: { orderId: order.id } }));
    assert.equal(s2Items.length, 0);
  });

  await raw.$disconnect();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows libsql 文件句柄偶发延迟释放，不阻断断言汇总
  }

  console.log(`\n跨租户隔离端到端验证：${passed} 通过，${failures.length} 失败`);
  if (failures.length > 0) {
    console.error("\n失败明细：\n" + failures.join("\n"));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
