-- 员工离职：新增离职日期 / 原因 / 备注三列（均可空，历史员工不受影响）
-- 语义：leaveDate 为空 = 未离职（在职或停用）；非空 = 已离职（终态，带离职日期）
-- 与 active 的分工：active=false 是可逆的临时停用；离职还需记录日期与原因。

-- AlterTable
ALTER TABLE "Staff" ADD COLUMN "leaveDate" DATETIME;
ALTER TABLE "Staff" ADD COLUMN "leaveNote" TEXT;
ALTER TABLE "Staff" ADD COLUMN "leaveReason" TEXT;
