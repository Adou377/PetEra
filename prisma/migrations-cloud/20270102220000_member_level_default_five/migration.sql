-- 内置默认会员等级：四级 → 五级（与五档金属视觉 暖铜/暖银/香槟金/深金/黑金 对齐）
--
-- 与本地 SQLite 迁移 20270102220000_member_level_default_five 语义一致：
-- 仅升级「语义等于旧内置四级默认」的配置，用户自定义配置一律不动。
-- 等级 key 集合保持兼容，新增 PLATINUM 作为第 4 档（深金），DIAMOND 仍为最高档（黑金）。
UPDATE "StoreSettings"
SET "memberLevelConfig" = '[{"key":"NORMAL","label":"暖铜会员","rechargeThreshold":0,"renewThreshold":0,"serviceDiscount":1,"productDiscount":1,"boardingDiscount":1},{"key":"SILVER","label":"暖银会员","rechargeThreshold":50000,"renewThreshold":50000,"serviceDiscount":0.95,"productDiscount":0.98,"boardingDiscount":0.98},{"key":"GOLD","label":"香槟金会员","rechargeThreshold":200000,"renewThreshold":200000,"serviceDiscount":0.9,"productDiscount":0.95,"boardingDiscount":0.95},{"key":"PLATINUM","label":"深金会员","rechargeThreshold":500000,"renewThreshold":500000,"serviceDiscount":0.88,"productDiscount":0.92,"boardingDiscount":0.92},{"key":"DIAMOND","label":"黑金会员","rechargeThreshold":1000000,"renewThreshold":1000000,"serviceDiscount":0.85,"productDiscount":0.9,"boardingDiscount":0.9}]'::jsonb
WHERE "memberLevelConfig" IS NOT NULL
  AND jsonb_typeof("memberLevelConfig") = 'array'
  AND jsonb_array_length("memberLevelConfig") = 4
  AND "memberLevelConfig"->0->>'key' = 'NORMAL'
  AND "memberLevelConfig"->0->>'label' = '普通会员'
  AND "memberLevelConfig"->0->>'rechargeThreshold' = '0'
  AND "memberLevelConfig"->0->>'serviceDiscount' = '1'
  AND "memberLevelConfig"->1->>'key' = 'SILVER'
  AND "memberLevelConfig"->1->>'label' = '银卡会员'
  AND "memberLevelConfig"->1->>'rechargeThreshold' = '50000'
  AND "memberLevelConfig"->1->>'serviceDiscount' = '0.95'
  AND "memberLevelConfig"->1->>'productDiscount' = '0.98'
  AND "memberLevelConfig"->1->>'boardingDiscount' = '0.98'
  AND "memberLevelConfig"->2->>'key' = 'GOLD'
  AND "memberLevelConfig"->2->>'label' = '金卡会员'
  AND "memberLevelConfig"->2->>'rechargeThreshold' = '200000'
  AND "memberLevelConfig"->2->>'serviceDiscount' = '0.9'
  AND "memberLevelConfig"->2->>'productDiscount' = '0.95'
  AND "memberLevelConfig"->2->>'boardingDiscount' = '0.95'
  AND "memberLevelConfig"->3->>'key' = 'DIAMOND'
  AND "memberLevelConfig"->3->>'label' = '钻石会员'
  AND "memberLevelConfig"->3->>'rechargeThreshold' = '500000'
  AND "memberLevelConfig"->3->>'serviceDiscount' = '0.85'
  AND "memberLevelConfig"->3->>'productDiscount' = '0.9'
  AND "memberLevelConfig"->3->>'boardingDiscount' = '0.9';
