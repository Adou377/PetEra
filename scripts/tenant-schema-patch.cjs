/**
 * 一次性 P1 schema 迁移工具：把双 schema 从 41 模型单店形态升级为租户形态。
 * 执行后即可删除；保留在仓库中仅用于审计本次批量改动规则。
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

const NEW_MODELS = `
// ============ 多租户与账号体系（P1） ============

model Store {
  id        String   @id @default(cuid())
  name      String
  phone     String?
  status    String   @default("ACTIVE")
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([status])
}

model StoreMember {
  id         String    @id @default(cuid())
  storeId    String
  userId     String
  role       String    @default("OWNER")
  status     String    @default("ACTIVE")
  invitedAt  DateTime?
  acceptedAt DateTime?
  createdAt  DateTime  @default(now())
  updatedAt  DateTime  @updatedAt

  @@unique([storeId, userId])
  @@index([userId])
}

model StoreInvitation {
  id         String    @id @default(cuid())
  storeId    String
  phone      String
  name       String?
  inviterId  String
  inviteKey  String    @unique
  expiresAt  DateTime
  acceptedAt DateTime?
  revokedAt  DateTime?
  createdAt  DateTime  @default(now())
  updatedAt  DateTime  @updatedAt

  @@index([storeId, phone])
}

model OperationIdempotency {
  id         String   @id @default(cuid())
  storeId    String
  opId       String
  opType     String
  resultJson Json?
  createdAt  DateTime @default(now())

  @@unique([storeId, opId])
  @@index([storeId, createdAt])
}

model AuditLog {
  id          String   @id @default(cuid())
  storeId     String
  actorUserId String
  action      String
  target      String
  detail      Json?
  createdAt   DateTime @default(now())

  @@index([storeId, createdAt])
}

model SmsCode {
  id           String    @id @default(cuid())
  phone        String
  // 仅 local-mock 路径本地生成验证码时存哈希；PNVS 路径由云端托管核验，本地不存明文或哈希
  codeHash     String?
  purpose      String
  expiresAt    DateTime
  attempts     Int       @default(0)
  consumedAt   DateTime?
  provider     String
  requestId    String?
  invitationId String?
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt

  @@index([phone, purpose])
  @@index([requestId])
}
`;

const EXCLUDED = new Set([
  "User",
  "Session",
  "Account",
  "Verification",
  "Store",
  "StoreMember",
  "StoreInvitation",
  "OperationIdempotency",
  "AuditLog",
  "SmsCode",
]);

function patch(file, isCloud) {
  let s = fs.readFileSync(file, "utf8");
  if (s.includes("model Store {")) {
    throw new Error(`${file} 已包含租户模型，跳过重复执行`);
  }

  // User.phone 全局唯一（手机号标识人）
  if (!/phone\s+String\?\s+@unique/.test(s)) {
    s = s.replace(/(\bphone\s+String\?)(\s*\n)/, "$1 @unique$2");
  }

  // Session 扩展 storeId? 与 mode
  s = s.replace(/model Session \{([\s\S]*?)\n\}/, (m, body) => {
    if (body.includes("storeId")) return m;
    return `model Session {${body}\n  storeId   String?\n  mode      String?\n}`;
  });

  let touched = 0;
  s = s.replace(/model (\w+) \{([\s\S]*?)\n\}/g, (m, name, body) => {
    if (EXCLUDED.has(name) || body.includes("storeId")) return m;
    touched += 1;
    const isSettings = name === "StoreSettings";
    let field;
    if (isCloud) {
      field = isSettings
        ? '  storeId String @unique\n'
        : '  storeId String\n';
    } else {
      field = isSettings
        ? '  storeId String @default("local-store") @unique\n'
        : '  storeId String @default("local-store")\n';
    }
    const idx = isSettings ? "" : "\n  @@index([storeId])";
    const firstAttr = body.search(/\n\s*@@/);
    let newBody;
    if (firstAttr >= 0) {
      newBody = body.slice(0, firstAttr) + "\n" + field + body.slice(firstAttr) + idx;
    } else {
      newBody = body + "\n" + field + idx;
    }
    return `model ${name} {${newBody}\n}`;
  });

  if (touched !== 37) {
    throw new Error(`${file} 预期改造 37 张业务表，实际 ${touched} 张`);
  }

  s = s.trimEnd() + "\n" + NEW_MODELS;
  fs.writeFileSync(file, s, "utf8");
  console.log(`[patch] ${path.relative(root, file)}：37 张业务表 + 6 个租户模型`);
}

patch(path.join(root, "prisma", "schema.prisma"), false);
patch(path.join(root, "prisma", "schema.cloud.prisma"), true);
