-- 旧数据回填（离职）：在引入 leaveDate 列之前，离职只能通过「active=false + 备注写明离职」表达
-- （本项目演示数据写「2026年8月离职」）。应用无法区分「临时停用」与「已离职」，
-- 导致这些旧记录仍显示「已停用」且还能重复办理离职。
--
-- 这里把备注中明确写了「离职」的旧记录补成正式离职记录：
--   离职日期 = 备注里的年 / 月 / 日（缺日按该月最后一天），解析不到日期时用迁移当天；
--   离职原因 = 「其他」（旧数据没有原因字段，原文仍留在备注里）。
--
-- 只处理 leaveDate 为空且已停用的记录；普通「临时停用」不受影响。
-- 时间写法与 Prisma 的 SQLite DateTime 一致（UTC ISO +00:00）；
-- 用 SQLite 的 'utc' 修饰把本地零点换算成 UTC 瞬间，保证各时区读回的本地日期一致。

WITH parsed AS (
  SELECT
    id,
    CASE
      WHEN instr(note, '年') > 0 AND instr(note, '月') > instr(note, '年')
      THEN substr(note, 1, instr(note, '年') - 1)
    END AS y,
    CASE
      WHEN instr(note, '年') > 0 AND instr(note, '月') > instr(note, '年')
      THEN substr('0' || substr(note, instr(note, '年') + 1, instr(note, '月') - instr(note, '年') - 1), -2)
    END AS m,
    CASE
      WHEN instr(note, '年') > 0 AND instr(note, '月') > instr(note, '年')
        AND instr(note, '日') > instr(note, '月')
      THEN substr('0' || substr(note, instr(note, '月') + 1, instr(note, '日') - instr(note, '月') - 1), -2)
    END AS d
  FROM "Staff"
  WHERE "leaveDate" IS NULL
    AND "active" = 0
    AND note LIKE '%离职%'
)
UPDATE "Staff"
SET
  "leaveDate" = strftime(
        '%Y-%m-%dT%H:%M:%f',
        datetime(
          CASE
            WHEN parsed.y IS NOT NULL AND parsed.m IS NOT NULL THEN
              CASE
                WHEN parsed.d IS NOT NULL
                THEN parsed.y || '-' || parsed.m || '-' || parsed.d
                ELSE date(parsed.y || '-' || parsed.m || '-01', '+1 month', '-1 day')
              END
            ELSE date('now', 'localtime')
          END || ' 00:00:00',
          'utc'
        )
      ) || '+00:00',
  "leaveReason" = '其他'
FROM parsed
WHERE "Staff".id = parsed.id;
