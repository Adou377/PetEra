-- 彻底删除成长值（GrowthLog）空壳表（用户确认项目尚未投产，无归档需求）
-- 该表从未承载有效读写，现整体移除；其索引与外键随表一并删除，无需单独处理。
-- 说明：历史迁移 20260918151043_init_sqlite / 20261101000000_member_tier 中的
-- GrowthLog 建表与 growthValue 列仅作历史记录保留，当前 schema 已不存在这些结构。

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

DROP TABLE "GrowthLog";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
