-- 历史单机账号只有 username/email（手机号占位邮箱），phone 列为空。
-- 云端与本地绑定均按 phone 检索身份，缺失会导致「登录说未注册、注册说已注册」。
-- 仅回填 username 为合法 11 位手机号且该手机号尚未被其他账号占用的行。
UPDATE "User"
SET "phone" = "username"
WHERE "phone" IS NULL
  AND length("username") = 11
  AND "username" GLOB '1[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
  AND NOT EXISTS (
    SELECT 1 FROM "User" AS other WHERE other."phone" = "User"."username"
  );
