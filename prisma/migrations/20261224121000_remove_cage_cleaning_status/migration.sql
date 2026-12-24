-- 移除笼位独立的「清洁中」状态：清洁为即时操作，不单独占用时间段。
-- SQLite 枚举以 TEXT 存储，故只需将历史 CLEANING 笼位归位为 FREE，无需改表结构。
UPDATE "Cage" SET "status" = 'FREE' WHERE "status" = 'CLEANING';
