#!/usr/bin/env node
/**
 * 从 prisma/schema.cloud.prisma 生成「单机数据导入」用的字段/枚举白名单：
 *   src/lib/contract/tenant-import-schema.ts
 *
 * 为什么要生成而不是手写：云端 schema 有 47 个模型、数百个标量字段，
 * 手写白名单必然与 schema 漂移；导入服务端按此白名单裁剪字段并逐字段校验枚举值，
 * 防止脏数据绕过枚举直写数据库导致 `where:{status}` 静默漏数。
 *
 * 用法：node scripts/generate-tenant-import-schema.cjs（或 npm run gen:import-schema）
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const schemaPath = path.join(root, "prisma", "schema.cloud.prisma");
const outPath = path.join(root, "src", "lib", "contract", "tenant-import-schema.ts");

const SCALAR_TYPES = new Map([
  ["String", "string"],
  ["Int", "number"],
  ["Boolean", "boolean"],
  ["Float", "number"],
  ["DateTime", "string"],
  ["Decimal", "string"],
  ["Json", "unknown"],
]);

const schema = fs.readFileSync(schemaPath, "utf8");
const body = schema
  .split("\n")
  .map((line) => {
    const idx = line.indexOf("//");
    return idx >= 0 ? line.slice(0, idx) : line;
  })
  .join("\n");

// ---- 枚举 ----
const enums = new Map();
for (const m of body.matchAll(/^enum\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
  const name = m[1];
  const values = m[2]
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.split(/\s+/)[0]);
  enums.set(name, values);
}

// ---- 模型 ----
const models = new Map();
for (const m of body.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
  const name = m[1];
  const fields = [];
  for (const rawLine of m[2].split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("@@")) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const [field, typeToken] = parts;
    const type = typeToken.replace(/[?\[\]]+$/g, "");
    const isScalar = SCALAR_TYPES.has(type) || enums.has(type);
    if (!isScalar) continue; // 关系字段，不属于表列
    fields.push({
      name: field,
      type,
      optional: typeToken.endsWith("?"),
    });
  }
  if (!fields.some((f) => f.name === "storeId")) continue; // 只导出带租户列的业务模型
  models.set(name, fields);
}

// ---- 生成 TS ----
const lines = [];
lines.push("// 本文件由 scripts/generate-tenant-import-schema.cjs 从 prisma/schema.cloud.prisma 生成，请勿手改。");
lines.push("// 重新生成：npm run gen:import-schema");
lines.push("");
lines.push("export const IMPORT_FIELD_TYPES = {");
for (const [model, fields] of [...models.entries()].sort()) {
  lines.push(`  ${model}: {`);
  for (const f of fields) {
    const tsType = enums.has(f.type) ? "string" : SCALAR_TYPES.get(f.type);
    lines.push(`    ${f.name}: ${JSON.stringify(tsType)},`);
  }
  lines.push("  },");
}
lines.push("} as const;");
lines.push("");
lines.push("export const IMPORT_ENUM_VALUES = {");
for (const [name, values] of [...enums.entries()].sort()) {
  lines.push(`  ${name}: ${JSON.stringify(values)},`);
}
lines.push("} as const;");
lines.push("");
lines.push("export const IMPORT_ENUM_FIELDS = {");
for (const [model, fields] of [...models.entries()].sort()) {
  const ef = fields.filter((f) => enums.has(f.type));
  if (ef.length === 0) continue;
  lines.push(`  ${model}: {`);
  for (const f of ef) {
    lines.push(`    ${f.name}: ${JSON.stringify(f.type)},`);
  }
  lines.push("  },");
}
lines.push("} as const;");
lines.push("");

fs.writeFileSync(outPath, lines.join("\n"), "utf8");
console.log(
  `[gen:import-schema] 生成 ${path.relative(root, outPath)}：${models.size} 个租户模型，${enums.size} 个枚举`
);
