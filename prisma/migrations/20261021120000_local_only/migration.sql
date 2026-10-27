-- 完全本地化：移除桌面端商业化许可与云同步相关表
-- 业务数据（会员/宠物/订单/库存/寄养等）不受影响
DROP TABLE "LocalAccount";
DROP TABLE "LicenseLease";
DROP TABLE "TrialCounter";
DROP TABLE "SyncCursor";
