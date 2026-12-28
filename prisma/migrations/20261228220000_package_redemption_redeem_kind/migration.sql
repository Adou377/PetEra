-- 套餐核销记录自足类型（P2-4）
--
-- 背景：PackageRedemption 原本只能通过 `orderItemId → OrderItem.redeemKind`
-- 反查核销的项目类型（SERVICE / PRODUCT）。而 OrderItem 一旦被删，
-- 核销记录就成了孤儿 —— `orderItem?.redeemKind` 是 undefined：
--   · 显示侧（会员套餐剩余次数）漏算已用次数 → 剩余次数虚高；
--   · 校验侧（结算时「套餐次数不足」检查）同样漏算 → 能超额核销。
--
-- 触发路径：重新结算 PENDING 单会 `orderItem.deleteMany({ orderId })`
--   清空原明细重建（挂单 / 预约签到单都走这条路），旧核销记录随之悬空。
--
-- 改动：PackageRedemption 冗余存一份 redeemKind，核销记录不再依赖 orderItem 存活。
--   · 历史数据：redeemKind 允许为 NULL；回填用 orderItem 关联能取到的部分，
--     取不到的（已是孤儿）保持 NULL —— 宁可少算也不虚高（校验侧对 NULL 记为「未知类型」不核销额度）。
--   · 应用侧仍在创建核销记录时写入 redeemKind。

-- AlterTable
ALTER TABLE "PackageRedemption" ADD COLUMN "redeemKind" TEXT;

-- 回填：能从 orderItem 取到类型的补上；已悬空的（orderItem 不存在）保持 NULL
UPDATE "PackageRedemption"
SET "redeemKind" = (
  SELECT "o"."redeemKind" FROM "OrderItem" "o" WHERE "o"."id" = "PackageRedemption"."orderItemId"
)
WHERE "orderItemId" IS NOT NULL
  AND "redeemKind" IS NULL;
