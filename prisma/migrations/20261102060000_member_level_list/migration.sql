-- 会员等级改为完全配置驱动的列表（数量不限，至少保留 1 个基础等级）
-- 数据层说明：Member.memberLevel、Order 快照等等级字段本已是 TEXT/字符串（非数据库枚举），
-- 因此无需删列或改列类型；本迁移只做无损数据兜底，保证旧库可直接使用新的列表模型。
--
-- 1) 旧库 / 新库未配置等级列表时，写入内置四级默认配置（即历史 NORMAL/SILVER/GOLD/DIAMOND），
--    不覆盖用户已保存的自定义配置，历史会员的 memberLevel 原值保持不变。
UPDATE "StoreSettings"
SET "memberLevelConfig" = '[{"key":"NORMAL","label":"普通会员","rechargeThreshold":0,"renewThreshold":0,"serviceDiscount":1,"productDiscount":1,"boardingDiscount":1},{"key":"SILVER","label":"银卡会员","rechargeThreshold":50000,"renewThreshold":50000,"serviceDiscount":0.95,"productDiscount":0.98,"boardingDiscount":0.98},{"key":"GOLD","label":"金卡会员","rechargeThreshold":200000,"renewThreshold":200000,"serviceDiscount":0.9,"productDiscount":0.95,"boardingDiscount":0.95},{"key":"DIAMOND","label":"钻石会员","rechargeThreshold":500000,"renewThreshold":500000,"serviceDiscount":0.85,"productDiscount":0.9,"boardingDiscount":0.9}]'
WHERE "memberLevelConfig" IS NULL;

-- 2) 历史空等级兜底到基础等级 NORMAL（仅处理异常空值，不触碰有效等级）。
UPDATE "Member"
SET "memberLevel" = 'NORMAL'
WHERE "memberLevel" IS NULL OR TRIM("memberLevel") = '';
