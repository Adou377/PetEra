-- 会员等级 / 保级门槛配置化：仅新增配置列，不重跑种子、不改历史数据
ALTER TABLE "StoreSettings" ADD COLUMN "memberLevelConfig" JSONB;
