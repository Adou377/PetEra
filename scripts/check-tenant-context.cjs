/**
 * 租户上下文静态守卫（P0 基础模式 / P1 严格模式）。
 *
 * 基础模式（默认，兼容 P0 单机版）：
 *   禁止业务 handler 从请求载荷读取 storeId（伪造 storeId 是串店风险源），
 *   租户 ID 只能由服务端会话经 Ctx / AsyncLocalStorage 注入。
 *
 * 严格模式（PETERA_TENANT_STRICT=1，P1 全库 storeId 改造完成后启用）：
 *   1. 验证唯一数据入口 src/lib/prisma.ts 与 electron/backend/prisma-stub.ts 均经 tenantScopedPrisma 包装；
 *   2. 验证租户作用域实现包含 CLOUD 模式强制 requireStoreId()（禁止回退默认租户）；
 *   3. 禁止 electron/backend/*.ts 通过 getPrisma().<业务模型> 绕过租户代理直查
 *      （storage.ts 的 StoreSettings 备份路径为已知例外，P2 租户化后移除）。
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const SCAN_DIRS = [
  "electron/backend",
  "electron/src",
  "src/lib/contract",
  "src/lib/ipc",
];

const CLIENT_STOREID_PATTERNS = [
  /\b(?:args|payload|input|params|body|envelope)\s*\??\.\s*storeId\b/,
  /\bconst\s*\{[^}]*\bstoreId\b[^}]*\}\s*=\s*(?:args|payload|input|params|body|envelope)\b/,
];

function collectFiles() {
  const files = [];
  for (const dir of SCAN_DIRS) {
    const base = path.join(root, dir);
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base)) {
      if (!name.endsWith(".ts")) continue;
      files.push(path.join(base, name));
    }
  }
  return files;
}

function main() {
  // P1 起默认严格模式；基础模式仅用于过渡期（PETERA_TENANT_BASE=1）
  const strict = process.env.PETERA_TENANT_BASE !== "1";
  const violations = [];
  const files = collectFiles();

  for (const file of files) {
    const rel = path.relative(root, file).replace(/\\/g, "/");
    const code = fs.readFileSync(file, "utf8");
    const lines = code.split(/\r?\n/);

    // 选店/切换门店请求允许携带目标 storeId，但服务端必须校验 ACTIVE 成员关系后重签会话（FR-05）
    const STORE_SELECT_ALLOWED = new Set([
      "electron/backend/cloud-auth.ts",
      "electron/backend/store-members.ts",
    ]);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
      if (STORE_SELECT_ALLOWED.has(rel)) return;
      if (CLIENT_STOREID_PATTERNS.some((re) => re.test(line))) {
        violations.push(`${rel}:${idx + 1} 从请求载荷读取 storeId（必须由服务端会话注入）`);
      }
    });

    // 租户管理/认证/备份服务需显式操作租户初始化或 Session 表，使用原始 client 并显式带 storeId
    const RAW_DB_ALLOWED = new Set([
      "electron/backend/storage.ts",
      "electron/backend/cloud-auth.ts",
      "electron/backend/store-members.ts",
      "electron/backend/local-bind.ts",
    ]);
    if (strict && rel.startsWith("electron/backend/") && !RAW_DB_ALLOWED.has(rel)) {
      const direct = /\bgetPrisma\(\)\s*\.\s*(?!\$)[a-zA-Z]+/.test(code);
      if (direct) {
        violations.push(`${rel} 严格模式：绕过 tenantScopedPrisma 直接访问 getPrisma() 业务模型`);
      }
    }
  }

  if (strict) {
    for (const rel of ["src/lib/prisma.ts", "electron/backend/prisma-stub.ts"]) {
      const code = fs.readFileSync(path.join(root, rel), "utf8");
      if (!code.includes("tenantScopedPrisma")) {
        violations.push(`${rel} 严格模式：未经过 tenantScopedPrisma 包装`);
      }
    }
    const guard = fs.readFileSync(path.join(root, "src/lib/tenant-db.ts"), "utf8");
    if (!guard.includes('ctx?.mode === "CLOUD"') || !guard.includes("requireStoreId()")) {
      violations.push("src/lib/tenant-db.ts 严格模式：CLOUD 未强制 requireStoreId()");
    }
  }

  if (violations.length > 0) {
    console.error(`[lint:tenant] 发现 ${violations.length} 处租户上下文违规：`);
    for (const v of violations) console.error("  - " + v);
    process.exit(1);
  }

  console.log(
    `[lint:tenant] 通过（扫描 ${files.length} 个文件，模式：${strict ? "严格" : "基础"}）`
  );
}

main();
