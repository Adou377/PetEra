-- 寄养按规格日价：
-- 1) StoreSettings 新增小/中/大三档预设日价（元），初始化本店价格 58 / 68 / 88
-- 2) Cage 新增挂牌日价，存量笼位按同一套价格幂等回填（仅回填 dailyRate = 0）
-- 3) 在住 / 历史 Boarding.dailyRate 为价格快照，不做任何改动

-- AlterTable
ALTER TABLE "StoreSettings" ADD COLUMN "boardingSmallDailyRate" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "StoreSettings" ADD COLUMN "boardingMediumDailyRate" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "StoreSettings" ADD COLUMN "boardingLargeDailyRate" DECIMAL NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Cage" ADD COLUMN "dailyRate" DECIMAL NOT NULL DEFAULT 0;

-- 初始化本店预设价（幂等：仅当仍为 0 时写入）
UPDATE "StoreSettings" SET "boardingSmallDailyRate" = 58 WHERE "boardingSmallDailyRate" = 0;
UPDATE "StoreSettings" SET "boardingMediumDailyRate" = 68 WHERE "boardingMediumDailyRate" = 0;
UPDATE "StoreSettings" SET "boardingLargeDailyRate" = 88 WHERE "boardingLargeDailyRate" = 0;

-- 存量笼位按规格回填（幂等）
UPDATE "Cage" SET "dailyRate" = 58 WHERE "size" = 'SMALL' AND "dailyRate" = 0;
UPDATE "Cage" SET "dailyRate" = 68 WHERE "size" = 'MEDIUM' AND "dailyRate" = 0;
UPDATE "Cage" SET "dailyRate" = 88 WHERE "size" = 'LARGE' AND "dailyRate" = 0;
