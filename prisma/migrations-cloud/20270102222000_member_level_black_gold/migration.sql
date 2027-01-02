-- 内置默认会员等级更名 + 最高档 key 重命名：DIAMOND → BLACK_GOLD
--
-- 与本地 SQLite 迁移 20270102222000_member_level_black_gold 语义一致：
-- 1) 语义等于旧默认五级（暖铜/暖银/香槟金/深金/黑金，最高档 DIAMOND）的配置整体替换为新默认；
-- 2) 其余含 key = DIAMOND 的自定义配置只做 key 重命名（名称/门槛/折扣/增删等级保留）；
-- 3) Member.memberLevel = 'DIAMOND' 同步改为 'BLACK_GOLD'。

-- 1) 旧默认五级 → 新默认五级
UPDATE "StoreSettings"
SET "memberLevelConfig" = '[{"key":"NORMAL","label":"基础会员","rechargeThreshold":0,"renewThreshold":0,"serviceDiscount":1,"productDiscount":1,"boardingDiscount":1},{"key":"SILVER","label":"白银会员","rechargeThreshold":50000,"renewThreshold":50000,"serviceDiscount":0.95,"productDiscount":0.98,"boardingDiscount":0.98},{"key":"GOLD","label":"黄金会员","rechargeThreshold":200000,"renewThreshold":200000,"serviceDiscount":0.9,"productDiscount":0.95,"boardingDiscount":0.95},{"key":"PLATINUM","label":"白金会员","rechargeThreshold":500000,"renewThreshold":500000,"serviceDiscount":0.88,"productDiscount":0.92,"boardingDiscount":0.92},{"key":"BLACK_GOLD","label":"黑金会员","rechargeThreshold":1000000,"renewThreshold":1000000,"serviceDiscount":0.85,"productDiscount":0.9,"boardingDiscount":0.9}]'::jsonb
WHERE "memberLevelConfig" IS NOT NULL
  AND jsonb_typeof("memberLevelConfig") = 'array'
  AND jsonb_array_length("memberLevelConfig") = 5
  AND "memberLevelConfig"->0->>'key' = 'NORMAL'
  AND "memberLevelConfig"->0->>'label' = '暖铜会员'
  AND "memberLevelConfig"->0->>'rechargeThreshold' = '0'
  AND "memberLevelConfig"->0->>'serviceDiscount' = '1'
  AND "memberLevelConfig"->1->>'key' = 'SILVER'
  AND "memberLevelConfig"->1->>'label' = '暖银会员'
  AND "memberLevelConfig"->1->>'rechargeThreshold' = '50000'
  AND "memberLevelConfig"->1->>'serviceDiscount' = '0.95'
  AND "memberLevelConfig"->1->>'productDiscount' = '0.98'
  AND "memberLevelConfig"->1->>'boardingDiscount' = '0.98'
  AND "memberLevelConfig"->2->>'key' = 'GOLD'
  AND "memberLevelConfig"->2->>'label' = '香槟金会员'
  AND "memberLevelConfig"->2->>'rechargeThreshold' = '200000'
  AND "memberLevelConfig"->2->>'serviceDiscount' = '0.9'
  AND "memberLevelConfig"->2->>'productDiscount' = '0.95'
  AND "memberLevelConfig"->2->>'boardingDiscount' = '0.95'
  AND "memberLevelConfig"->3->>'key' = 'PLATINUM'
  AND "memberLevelConfig"->3->>'label' = '深金会员'
  AND "memberLevelConfig"->3->>'rechargeThreshold' = '500000'
  AND "memberLevelConfig"->3->>'serviceDiscount' = '0.88'
  AND "memberLevelConfig"->3->>'productDiscount' = '0.92'
  AND "memberLevelConfig"->3->>'boardingDiscount' = '0.92'
  AND "memberLevelConfig"->4->>'key' = 'DIAMOND'
  AND "memberLevelConfig"->4->>'label' = '黑金会员'
  AND "memberLevelConfig"->4->>'rechargeThreshold' = '1000000'
  AND "memberLevelConfig"->4->>'serviceDiscount' = '0.85'
  AND "memberLevelConfig"->4->>'productDiscount' = '0.9'
  AND "memberLevelConfig"->4->>'boardingDiscount' = '0.9';

-- 2) 自定义配置：含 key = DIAMOND 的元素重命名为 BLACK_GOLD（保持原顺序）
UPDATE "StoreSettings"
SET "memberLevelConfig" = (
  SELECT jsonb_agg(
    CASE
      WHEN elem->>'key' = 'DIAMOND' THEN jsonb_set(elem, '{key}', '"BLACK_GOLD"')
      ELSE elem
    END
    ORDER BY ord
  )
  FROM jsonb_array_elements("StoreSettings"."memberLevelConfig") WITH ORDINALITY AS t(elem, ord)
)
WHERE "memberLevelConfig" IS NOT NULL
  AND jsonb_typeof("memberLevelConfig") = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements("StoreSettings"."memberLevelConfig") AS e
    WHERE e->>'key' = 'DIAMOND'
  );

-- 3) 已落库会员等级同步重命名
UPDATE "Member"
SET "memberLevel" = 'BLACK_GOLD'
WHERE "memberLevel" = 'DIAMOND';
