// 等级视觉派生（金属族 / 工艺 / 插值）单元测试 + 后端字段契约断言。
//
// 跑法：
//   npx tsx scripts/member-level-visual.test.ts                    # 纯函数部分
//   NODE_OPTIONS="--conditions=react-server" npx tsx scripts/member-level-visual.test.ts
//
// 覆盖范围（docs/plans/会员中心UI落地spec.md §1.4 / §4）：
//   1) 金属族派生：≤5 档整数槽位、≥6 档连续插值；首尾恒为暖铜 / 黑金
//   2) 材质词校正：保守（±1 族邻域）、不倒挂
//   3) 严格递增投影：相邻两档不重复、结果落在 0..4
//   4) 后端 listMembers / getMemberDetail 确实输出 levelRank/levelTotal/levelFamily/levelCraft/levelMix
//      （getMemberDetail 结尾有 `as unknown as MemberDetail` 强转，漏字段 TS 不报错 → 必须断言）

import {
  describeLevelVisualChanges,
  levelFamilyName,
  resolveLevelVisuals,
} from "@/lib/member-level-visual";
import { LEVELS } from "@/lib/member-level";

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
async function checkAsync(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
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
function ok(v: unknown, label = ""): void {
  if (!v) throw new Error(`${label} 为空`);
}

function levels(...labels: string[]) {
  return labels.map((label, index) => ({
    key: `L${index}`,
    label,
  }));
}

console.log("— 纯函数：金属族派生 —");

check("4 档 → 暖铜 / 暖银 / 香槟金 / 黑金", () => {
  const map = resolveLevelVisuals(levels("普通会员", "银卡会员", "金卡会员", "钻石会员"));
  eq(map.get("L0")!.family, 1, "第 1 档族");
  eq(map.get("L1")!.family, 2, "第 2 档族");
  eq(map.get("L2")!.family, 3, "第 3 档族");
  eq(map.get("L3")!.family, 5, "第 4 档族");
  eq(map.get("L0")!.mix, 0, "第 1 档插值");
  eq(map.get("L3")!.mix, 0, "末档插值");
});

check("5 档 → 1..5 且印记形态 = 金属族", () => {
  const map = resolveLevelVisuals(
    levels("普通会员", "银卡会员", "金卡会员", "深金会员", "钻石会员")
  );
  const families = [0, 1, 2, 3, 4].map((i) => map.get(`L${i}`)!.family);
  eq(families.join(","), "1,2,3,4,5", "族序列");
  const crafts = [0, 1, 2, 3, 4].map((i) => map.get(`L${i}`)!.craft);
  eq(crafts.join(","), "1,2,3,4,5", "工艺序列");
});

check("任意档数：相邻两档严格递增（family+mix 连续位置）、首尾为暖铜 / 黑金", () => {
  for (let total = 2; total <= 12; total++) {
    const map = resolveLevelVisuals(levels(...Array.from({ length: total }, (_, i) => `等级${i}`)));
    const items = Array.from({ length: total }, (_, i) => map.get(`L${i}`)!);
    for (let i = 1; i < total; i++) {
      const prev = items[i - 1]!.family + items[i - 1]!.mix;
      const next = items[i]!.family + items[i]!.mix;
      ok(
        next > prev,
        `${total} 档时第 ${i} 档未严格递增（${prev} → ${next}）`
      );
      ok(
        items[i]!.family >= items[i - 1]!.family,
        `${total} 档时第 ${i} 档族发生倒挂`
      );
    }
    eq(items[0]!.family, 1, `${total} 档首档族`);
    eq(items[total - 1]!.family, 5, `${total} 档末档族`);
    for (const item of items) {
      ok(item.family >= 1 && item.family <= 5, "族越界");
      ok(item.craft >= 1 && item.craft <= 5, "工艺越界");
      ok(item.mix >= 0 && item.mix <= 1, "插值越界");
    }
  }
});

check("≤5 档：金属族本身严格递增（整数族步距 ε=1）", () => {
  for (let total = 2; total <= 5; total++) {
    const map = resolveLevelVisuals(levels(...Array.from({ length: total }, (_, i) => `等级${i}`)));
    const items = Array.from({ length: total }, (_, i) => map.get(`L${i}`)!);
    for (let i = 1; i < total; i++) {
      ok(
        items[i]!.family > items[i - 1]!.family,
        `${total} 档时第 ${i} 档族未严格递增`
      );
      eq(items[i]!.mix, 0, `${total} 档时第 ${i} 档不应有插值`);
    }
  }
});

check("6 档及以上出现族间插值（mix > 0），且末族 mix = 0", () => {
  const map = resolveLevelVisuals(
    levels("普通", "入门", "进阶", "尊享", "卓越", "至尊")
  );
  const mixes = [0, 1, 2, 3, 4, 5].map((i) => map.get(`L${i}`)!.mix);
  ok(mixes.some((m) => m > 0), "6 档应出现插值");
  eq(mixes[5], 0, "末档插值应为 0");
  const families = [0, 1, 2, 3, 4, 5].map((i) => map.get(`L${i}`)!.family);
  ok(families[5] === 5, "末档应为黑金族");
});

console.log("— 纯函数：材质词校正 —");

check("内置默认五级：名称统一以「会员」结尾、key 与档位对应、视觉按位次 1..5", () => {
  eq(LEVELS.length, 5, "默认等级数量");
  eq(
    LEVELS.map((level) => level.key).join(","),
    "NORMAL,SILVER,GOLD,PLATINUM,BLACK_GOLD",
    "默认等级 key 序列"
  );
  eq(
    LEVELS.map((level) => level.label).join(","),
    "基础会员,白银会员,黄金会员,白金会员,黑金会员",
    "默认等级名称序列"
  );
  const map = resolveLevelVisuals(LEVELS);
  LEVELS.forEach((level, index) => {
    const visual = map.get(level.key);
    ok(visual, `${level.label} 缺少视觉派生`);
    ok(level.label.endsWith("会员"), `${level.label} 名称应以「会员」结尾`);
    eq(visual!.family, index + 1, `${level.label} 金属族`);
    eq(visual!.craft, index + 1, `${level.label} 印记形态`);
    eq(visual!.mix, 0, `${level.label} 插值`);
  });
});

check("材质词在 ±1 族邻域内时采纳（银→族 2）", () => {
  // 4 档基础派生为 [1,2,3,5]；把第 2 档改成「香槟金」→ 期望族 3（邻域内，等于基础值）
  const map = resolveLevelVisuals(levels("普通会员", "银卡会员", "香槟金会员", "钻石会员"));
  eq(map.get("L1")!.family, 2, "银卡会员");
  eq(map.get("L2")!.family, 3, "香槟金会员");
});

check("材质词跨族过远时忽略（不强行改族）", () => {
  // 第 1 档基础族为 1，「钻石会员」期望族 5，|5-1|>1 → 忽略，仍为最低档族
  const map = resolveLevelVisuals(levels("钻石会员", "银卡会员", "金卡会员", "深金会员"));
  eq(map.get("L0")!.family, 1, "第 1 档族");
});

check("材质词校正不造成倒挂（低等级不会更贵气）", () => {
  // 第 1 档「黄金会员」期望族 3，但基础族为 1 → 邻域内；第 2 档基础族 2，
  // 校正后 3 > 2 属于倒挂 → 拒绝采纳
  const map = resolveLevelVisuals(levels("黄金会员", "金卡会员", "金卡会员二", "钻石会员"));
  ok(map.get("L0")!.family <= map.get("L1")!.family, "第 1 档不得比第 2 档更贵气");
});

check("不收录「铂金」（落到「金」→族 3）", () => {
  const map = resolveLevelVisuals(levels("铂金会员", "银卡会员", "金卡会员", "钻石会员"));
  eq(map.get("L0")!.family, 1, "铂金不改变基础族（跨族过远被忽略）");
});

console.log("— 纯函数：变化摘要 —");

check("describeLevelVisualChanges 只报金属族变化的等级", () => {
  const before = resolveLevelVisuals(levels("普通会员", "银卡会员", "金卡会员", "钻石会员"));
  const after = resolveLevelVisuals(levels("普通会员", "银卡会员", "深金会员", "钻石会员"));
  const labels = new Map([
    ["L0", "普通会员"],
    ["L1", "银卡会员"],
    ["L2", "深金会员"],
    ["L3", "钻石会员"],
  ]);
  const changes = describeLevelVisualChanges(before, after, labels);
  eq(changes.length, 1, "变化条数");
  ok(changes[0]!.includes("深金会员"), "变化项应含等级名");
  ok(changes[0]!.includes(levelFamilyName(before.get("L2")!.family)), "变化项应含原族名");
  ok(changes[0]!.includes(levelFamilyName(after.get("L2")!.family)), "变化项应含新族名");
});

// ---------- 后端字段契约（需要数据库） ----------
async function checkBackendContract(): Promise<void> {
  console.log("— 后端：listMembers / getMemberDetail 输出等级视觉字段 —");
  try {
    const { listMembers, getMemberDetail } = await import("../electron/backend/members");
    const list = await listMembers(undefined, {} as never);
    ok(list.length > 0, "会员列表非空");

    check("listMembers 每条都带 5 个等级视觉字段", () => {
      for (const m of list) {
        ok(typeof m.levelRank === "number", `${m.id} levelRank`);
        ok(typeof m.levelTotal === "number", `${m.id} levelTotal`);
        ok(m.levelFamily >= 1 && m.levelFamily <= 5, `${m.id} levelFamily`);
        ok(m.levelCraft >= 1 && m.levelCraft <= 5, `${m.id} levelCraft`);
        ok(m.levelMix >= 0 && m.levelMix <= 1, `${m.id} levelMix`);
        ok(m.levelRank >= 0 && m.levelRank < m.levelTotal, `${m.id} levelRank 越界`);
      }
    });

    await checkAsync(
      "getMemberDetail 同样带 5 个等级视觉字段（强转不掩盖漏字段）",
      async () => {
        const first = list[0]!;
        const detail = await getMemberDetail({ memberId: first.id }, {} as never);
        ok(typeof detail.levelRank === "number", "levelRank");
        ok(typeof detail.levelTotal === "number", "levelTotal");
        ok(detail.levelFamily >= 1 && detail.levelFamily <= 5, "levelFamily");
        ok(detail.levelCraft >= 1 && detail.levelCraft <= 5, "levelCraft");
        ok(detail.levelMix >= 0 && detail.levelMix <= 1, "levelMix");
        eq(detail.levelTotal, list[0]!.levelTotal, "等级总数应与列表一致");
        eq(detail.levelFamily, list[0]!.levelFamily, "金属族应与列表一致");
      }
    );
  } catch (e) {
    failures.push(`后端字段断言未执行：${(e as Error).message}`);
    console.log(`  ! 后端字段断言未执行：${(e as Error).message}`);
  }
}

// ---------- 汇总 ----------
async function main(): Promise<void> {
  // 后端断言使用独立临时库（不依赖开发库是否有演示数据），建表 + 造一条会员后执行
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { execSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "petera-level-visual-"));
  const dbPath = join(dir, "test.db").replace(/\\/g, "/");
  let prismaClient: { $disconnect: () => Promise<void> } | null = null;
  try {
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
    process.env.DATABASE_URL = `file:${dbPath}`;
    const { prisma } = await import("@/lib/prisma");
    prismaClient = prisma;
    await prisma.member.create({
      data: { name: "测试会员", phone: "13800000000" },
    });
    await checkBackendContract();
  } finally {
    await prismaClient?.$disconnect().catch(() => {});
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 下 SQLite 文件句柄可能稍后才释放，临时目录留给系统清理
    }
  }
  console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length > 0) {
    console.log("\n失败明细：");
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
}

void main();
