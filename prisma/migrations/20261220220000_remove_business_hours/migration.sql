-- 彻底移除门店信息中的营业时间字段（开发期，用户确认可接受破坏性改动）
-- businessHours 无索引、无外键引用，直接 DROP COLUMN 即可。
-- 注意：历史迁移中的 businessHours 列定义仅作历史记录保留，不修改。

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

ALTER TABLE "StoreSettings" DROP COLUMN "businessHours";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
