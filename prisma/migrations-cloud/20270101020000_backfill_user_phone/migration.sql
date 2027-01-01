-- 历史单机账号只有 username/email（手机号占位邮箱），phone 列为空。
-- 云端登录/注册/找回密码/邀请均按 phone 检索身份，缺失会导致「登录说未注册、注册说已注册」。
-- 仅回填 username 为合法 11 位手机号且该手机号尚未被其他账号占用的行。
UPDATE "User" AS u
SET "phone" = u."username"
WHERE u."phone" IS NULL
  AND u."username" ~ '^1[0-9]{10}$'
  AND NOT EXISTS (
    SELECT 1 FROM "User" AS other WHERE other."phone" = u."username"
  );
