-- CreateTable
CREATE TABLE "HoldOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "holdNo" TEXT NOT NULL,
    "memberId" TEXT,
    "memberName" TEXT,
    "memberPhone" TEXT,
    "items" JSONB NOT NULL,
    "waiveCents" INTEGER NOT NULL DEFAULT 0,
    "staffId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "takenAt" DATETIME,
    "cancelledAt" DATETIME,
    CONSTRAINT "HoldOrder_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "HoldOrder_holdNo_key" ON "HoldOrder"("holdNo");

-- CreateIndex
CREATE INDEX "HoldOrder_status_createdAt_idx" ON "HoldOrder"("status", "createdAt");
