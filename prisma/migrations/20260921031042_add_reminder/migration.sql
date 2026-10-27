-- CreateTable
CREATE TABLE "Reminder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "refKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "memberId" TEXT,
    "petId" TEXT,
    "productId" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "dueAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" DATETIME,
    CONSTRAINT "Reminder_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Reminder_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Reminder_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_StoreSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "storeName" TEXT NOT NULL,
    "phone" TEXT,
    "businessHours" TEXT,
    "pointsPerYuan" INTEGER NOT NULL DEFAULT 1,
    "pointsValidMonths" INTEGER NOT NULL DEFAULT 12,
    "boardingDefaultDeposit" DECIMAL NOT NULL DEFAULT 0,
    "printSettings" JSONB,
    "reminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_StoreSettings" ("boardingDefaultDeposit", "businessHours", "id", "phone", "pointsPerYuan", "pointsValidMonths", "printSettings", "storeName", "updatedAt") SELECT "boardingDefaultDeposit", "businessHours", "id", "phone", "pointsPerYuan", "pointsValidMonths", "printSettings", "storeName", "updatedAt" FROM "StoreSettings";
DROP TABLE "StoreSettings";
ALTER TABLE "new_StoreSettings" RENAME TO "StoreSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Reminder_refKey_key" ON "Reminder"("refKey");

-- CreateIndex
CREATE INDEX "Reminder_status_dueAt_idx" ON "Reminder"("status", "dueAt");

-- CreateIndex
CREATE INDEX "Reminder_type_idx" ON "Reminder"("type");
