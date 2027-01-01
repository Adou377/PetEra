-- 单机数据导入暂存表（云端 PG）：分片暂存与租户行级隔离
CREATE TABLE "LocalImportJob" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'STAGING',
    "sourceStoreId" TEXT,
    "manifest" JSONB NOT NULL,
    "totalChunks" INTEGER NOT NULL,
    "totalChars" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocalImportJob_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LocalImportChunk" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "data" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LocalImportChunk_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LocalImportJob_storeId_idx" ON "LocalImportJob"("storeId");
CREATE INDEX "LocalImportJob_expiresAt_idx" ON "LocalImportJob"("expiresAt");
CREATE UNIQUE INDEX "LocalImportChunk_jobId_seq_key" ON "LocalImportChunk"("jobId", "seq");
CREATE INDEX "LocalImportChunk_storeId_idx" ON "LocalImportChunk"("storeId");

-- 暂存分片同样按租户隔离，防止跨门店读取他人上传的数据
ALTER TABLE "LocalImportJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LocalImportJob" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "LocalImportJob"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));

ALTER TABLE "LocalImportChunk" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LocalImportChunk" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "LocalImportChunk"
  USING ("storeId" = current_setting('app.store_id', true))
  WITH CHECK ("storeId" = current_setting('app.store_id', true));
