-- 备份目录可配置：仅新增可空列，属于无损迁移。
-- 旧数据库该列为 NULL，继续使用默认目录 <userData>/backups，升级后行为不变。
-- 不迁移、不删除任何历史备份文件。

ALTER TABLE "StoreSettings" ADD COLUMN "backupDir" TEXT;
