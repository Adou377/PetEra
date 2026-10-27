// tsx 运行脚本时的 server-only 桩（Node --require 预加载）
// 先加载 dotenv，确保 ledger 内部 prisma 单例能拿到 DATABASE_URL
require("dotenv").config({ path: ".env" });
require("dotenv").config({ path: ".env.local" });

const Module = require("module");
const path = require("path");

function stub(p) {
  if (Module._cache[p]) return;
  const shim = new Module(p);
  shim.filename = p;
  shim.paths = Module._nodeModulePaths(path.dirname(p));
  shim.exports = {};
  Module._cache[p] = shim;
}

// 覆盖 "server-only" 别名与真实安装路径两种解析键
stub("server-only");
try {
  const resolved = require.resolve("server-only", {
    paths: [process.cwd()],
  });
  stub(resolved);
} catch {
  // 未安装则忽略
}
