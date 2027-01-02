-- 内置默认会员等级更名 + 最高档 key 重命名：DIAMOND → BLACK_GOLD
--
-- 背景：
-- 1) 20270102220000 把内置默认四级升级为五级，名称沿用了视觉色号词（暖铜/暖银/香槟金/深金/黑金），
--    最高档 key 仍是历史值 DIAMOND；现在统一改为面向顾客的名称：
--    基础会员 / 白银会员 / 黄金会员 / 白金会员 / 黑金会员，key 为 NORMAL / SILVER / GOLD / PLATINUM / BLACK_GOLD。
-- 2) 只改写「未被自定义」的默认配置；自定义配置只做 key 重命名（DIAMOND → BLACK_GOLD），
--    名称、门槛、折扣、增删等级一律保留。
-- 3) 已落库的 Member.memberLevel = 'DIAMOND' 同步改为 'BLACK_GOLD'，与配置 key 保持一致。

-- 1) 旧默认五级（暖铜/暖银/香槟金/深金/黑金，最高档 DIAMOND）→ 新默认五级
UPDATE "StoreSettings"
SET "memberLevelConfig" = '[{"key":"NORMAL","label":"基础会员","rechargeThreshold":0,"renewThreshold":0,"serviceDiscount":1,"productDiscount":1,"boardingDiscount":1},{"key":"SILVER","label":"白银会员","rechargeThreshold":50000,"renewThreshold":50000,"serviceDiscount":0.95,"productDiscount":0.98,"boardingDiscount":0.98},{"key":"GOLD","label":"黄金会员","rechargeThreshold":200000,"renewThreshold":200000,"serviceDiscount":0.9,"productDiscount":0.95,"boardingDiscount":0.95},{"key":"PLATINUM","label":"白金会员","rechargeThreshold":500000,"renewThreshold":500000,"serviceDiscount":0.88,"productDiscount":0.92,"boardingDiscount":0.92},{"key":"BLACK_GOLD","label":"黑金会员","rechargeThreshold":1000000,"renewThreshold":1000000,"serviceDiscount":0.85,"productDiscount":0.9,"boardingDiscount":0.9}]'
WHERE "memberLevelConfig" IS NOT NULL
  AND json_valid("memberLevelConfig")
  AND json_type("memberLevelConfig") = 'array'
  AND json_array_length("memberLevelConfig") = 5
  AND json_extract("memberLevelConfig", '$[0].key') = 'NORMAL'
  AND json_extract("memberLevelConfig", '$[0].label') = '暖铜会员'
  AND json_extract("memberLevelConfig", '$[0].rechargeThreshold') = 0
  AND json_extract("memberLevelConfig", '$[0].serviceDiscount') = 1
  AND json_extract("memberLevelConfig", '$[1].key') = 'SILVER'
  AND json_extract("memberLevelConfig", '$[1].label') = '暖银会员'
  AND json_extract("memberLevelConfig", '$[1].rechargeThreshold') = 50000
  AND json_extract("memberLevelConfig", '$[1].serviceDiscount') = 0.95
  AND json_extract("memberLevelConfig", '$[1].productDiscount') = 0.98
  AND json_extract("memberLevelConfig", '$[1].boardingDiscount') = 0.98
  AND json_extract("memberLevelConfig", '$[2].key') = 'GOLD'
  AND json_extract("memberLevelConfig", '$[2].label') = '香槟金会员'
  AND json_extract("memberLevelConfig", '$[2].rechargeThreshold') = 200000
  AND json_extract("memberLevelConfig", '$[2].serviceDiscount') = 0.9
  AND json_extract("memberLevelConfig", '$[2].productDiscount') = 0.95
  AND json_extract("memberLevelConfig", '$[2].boardingDiscount') = 0.95
  AND json_extract("memberLevelConfig", '$[3].key') = 'PLATINUM'
  AND json_extract("memberLevelConfig", '$[3].label') = '深金会员'
  AND json_extract("memberLevelConfig", '$[3].rechargeThreshold') = 500000
  AND json_extract("memberLevelConfig", '$[3].serviceDiscount') = 0.88
  AND json_extract("memberLevelConfig", '$[3].productDiscount') = 0.92
  AND json_extract("memberLevelConfig", '$[3].boardingDiscount') = 0.92
  AND json_extract("memberLevelConfig", '$[4].key') = 'DIAMOND'
  AND json_extract("memberLevelConfig", '$[4].label') = '黑金会员'
  AND json_extract("memberLevelConfig", '$[4].rechargeThreshold') = 1000000
  AND json_extract("memberLevelConfig", '$[4].serviceDiscount') = 0.85
  AND json_extract("memberLevelConfig", '$[4].productDiscount') = 0.9
  AND json_extract("memberLevelConfig", '$[4].boardingDiscount') = 0.9;

-- 2) 其余配置（用户自定义 / 历史四级默认后又被升级过的自定义）：仅把 key = DIAMOND 改为 BLACK_GOLD
UPDATE "StoreSettings"
SET "memberLevelConfig" = json_set(
  "memberLevelConfig",
  (
    SELECT '$[' || "key" || '].key'
    FROM json_each("StoreSettings"."memberLevelConfig")
    WHERE json_extract("value", '$.key') = 'DIAMOND'
    LIMIT 1
  ),
  'BLACK_GOLD'
)
WHERE "memberLevelConfig" IS NOT NULL
  AND json_valid("memberLevelConfig")
  AND json_type("memberLevelConfig") = 'array'
  AND EXISTS (
    SELECT 1
    FROM json_each("StoreSettings"."memberLevelConfig")
    WHERE json_extract("value", '$.key') = 'DIAMOND'
  );

-- 3) 已落库会员等级同步重命名（与配置 key 保持一致，不改变档位高低）
UPDATE "Member"
SET "memberLevel" = 'BLACK_GOLD'
WHERE "memberLevel" = 'DIAMOND';
