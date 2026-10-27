// CLI 种子入口（prisma.config.ts 中配置为 `tsx prisma/seed.ts`）
// 重建开发演示库：核心引导数据 + 完整演示数据
import { prisma } from "../scripts/db-client";
import { seedCoreData, seedDemoData } from "../src/lib/db/seed";

async function main() {
  await seedCoreData(prisma);
  await seedDemoData(prisma);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
