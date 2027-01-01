-- 单机数据导入暂存表（本地 SQLite 与云端 PG 结构一致；桌面端不写这两张表，仅云端暂存分片）
CREATE TABLE "LocalImportJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'STAGING',
    "sourceStoreId" TEXT,
    "manifest" JSONB NOT NULL,
    "totalChunks" INTEGER NOT NULL,
    "totalChars" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL
);

CREATE TABLE "LocalImportChunk" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "data" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "LocalImportJob_storeId_idx" ON "LocalImportJob"("storeId");
CREATE INDEX "LocalImportJob_expiresAt_idx" ON "LocalImportJob"("expiresAt");
CREATE UNIQUE INDEX "LocalImportChunk_jobId_seq_key" ON "LocalImportChunk"("jobId", "seq");
CREATE INDEX "LocalImportChunk_storeId_idx" ON "LocalImportChunk"("storeId");
