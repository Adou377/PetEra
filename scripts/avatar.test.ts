// 账号头像引用纯函数单测：resolveAvatarSrc / validateAvatarDataUrl
// 跑法：npx tsx scripts/avatar.test.ts
import assert from "node:assert/strict";
import {
  AVATAR_STORED_MAX_BYTES,
  resolveAvatarSrc,
  validateAvatarDataUrl,
} from "../src/lib/avatar";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

// 合法 PNG 头 + 填充字节，恰好超过落库上限
const oversized =
  "data:image/png;base64," +
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(AVATAR_STORED_MAX_BYTES),
  ]).toString("base64");

assert.equal(resolveAvatarSrc(null), null);
assert.equal(resolveAvatarSrc(undefined), null);
assert.equal(resolveAvatarSrc(""), null);
assert.equal(resolveAvatarSrc(PNG), PNG);
assert.equal(resolveAvatarSrc("https://cdn.example.com/avatar.webp"), "https://cdn.example.com/avatar.webp");
assert.equal(resolveAvatarSrc("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), null);

assert.deepEqual(validateAvatarDataUrl(null), { ok: true, dataUrl: null });
assert.deepEqual(validateAvatarDataUrl(""), { ok: true, dataUrl: null });
assert.deepEqual(validateAvatarDataUrl(PNG), { ok: true, dataUrl: PNG });
assert.equal(validateAvatarDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=").ok, false);
assert.equal(validateAvatarDataUrl("data:image/png;base64,bm90LWEtcG5n").ok, false);
assert.equal(validateAvatarDataUrl(oversized).ok, false);
assert.equal(validateAvatarDataUrl("https://cdn.example.com/avatar.webp").ok, false);

console.log("[avatar.test] PASS · 12 项断言");
