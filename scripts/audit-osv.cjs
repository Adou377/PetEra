// 依赖漏洞审计（npm audit 替代）：走 OSV.dev API（当前网络可达，官方 registry audit 端点不可达）。
// 用法：npm run audit:osv
//   读取 package-lock.json（v3 packages 布局）→ 批量查询 OSV → 输出受影响依赖与漏洞清单。
//   发现漏洞时退出码 1（CI 门禁可用）；--prod 只查生产依赖。
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const OSV_BATCH = "https://api.osv.dev/v1/querybatch";
const OSV_VULN = "https://api.osv.dev/v1/vulns/";
const BATCH_SIZE = 200; // querybatch 单次上限 1000 查询，取小值降低超时风险

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function collectDeps(prodOnly) {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf-8"));
  const packages = lock.packages ?? {};
  const deps = [];
  for (const [key, meta] of Object.entries(packages)) {
    if (!key || !key.startsWith("node_modules/")) continue;
    // 只取顶层与嵌套实际安装条目；workspace 链接（link:）与 bundled 未展开项跳过
    if (!meta.version || meta.link) continue;
    if (prodOnly && meta.dev) continue;
    const name = key.slice("node_modules/".length).replace(/node_modules\//g, "");
    deps.push({ name, version: meta.version, dev: Boolean(meta.dev), key });
  }
  // 同名多实例去重（按 name@version 唯一）
  const seen = new Set();
  return deps.filter((d) => {
    const k = `${d.name}@${d.version}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function queryVulnIds(deps) {
  const idByIndex = new Map();
  for (let i = 0; i < deps.length; i += BATCH_SIZE) {
    const batch = deps.slice(i, i + BATCH_SIZE);
    const body = {
      queries: batch.map((d) => ({
        package: { name: d.name, ecosystem: "npm" },
        version: d.version,
      })),
    };
    const res = await postJson(OSV_BATCH, body);
    const results = res.results ?? [];
    results.forEach((r, j) => {
      const vulns = r.vulns ?? [];
      if (vulns.length > 0) idByIndex.set(i + j, vulns.map((v) => v.id));
    });
  }
  return idByIndex;
}

async function fetchVuln(id) {
  const res = await fetch(OSV_VULN + id);
  if (!res.ok) return null;
  return res.json();
}

function severityOf(vuln) {
  const sev = (vuln.severity ?? []).find((s) => s.type === "CVSS_V3") ?? (vuln.severity ?? [])[0];
  return sev ? sev.score : "UNKNOWN";
}

function aliasGhsa(vuln) {
  const alias = (vuln.aliases ?? []).find((a) => a.startsWith("GHSA-"));
  return alias ?? vuln.id;
}

async function main() {
  const prodOnly = process.argv.includes("--prod");
  const deps = collectDeps(prodOnly);
  console.log(`· 待审计依赖 ${deps.length} 个（${prodOnly ? "仅生产" : "含 dev"}），数据源 api.osv.dev`);
  if (deps.length === 0) {
    console.log("未收集到依赖，请确认 package-lock.json 为 v3 packages 布局");
    process.exit(2);
  }

  let idByIndex;
  try {
    idByIndex = await queryVulnIds(deps);
  } catch (e) {
    console.error(`OSV 查询失败：${e.message}`);
    process.exit(2);
  }
  if (idByIndex.size === 0) {
    console.log("✓ 全部依赖未发现已知漏洞");
    return;
  }

  const detailCache = new Map();
  const affected = [];
  for (const [idx, ids] of idByIndex) {
    const dep = deps[idx];
    const vulns = [];
    for (const id of ids) {
      let v = detailCache.get(id);
      if (v === undefined) {
        v = (await fetchVuln(id).catch(() => null)) ?? null;
        detailCache.set(id, v);
      }
      if (v) vulns.push(v);
    }
    if (vulns.length > 0) affected.push({ dep, vulns });
  }

  affected.sort((a, b) => b.vulns.length - a.vulns.length);
  let total = 0;
  console.log(`\n受影响依赖 ${affected.length} 个：\n`);
  for (const { dep, vulns } of affected) {
    total += vulns.length;
    console.log(
      `${dep.name}@${dep.version}${dep.dev ? "  [dev]" : ""}  —  ${vulns.length} 个漏洞`
    );
    for (const v of vulns) {
      const fixed = (v.affected ?? [])
        .flatMap((a) => a.ranges ?? [])
        .flatMap((r) => r.events ?? [])
        .filter((e) => e.fixed)
        .map((e) => e.fixed);
      console.log(
        `    ${aliasGhsa(v)}  ${severityOf(v)}  ${v.summary ?? (v.details ?? "").slice(0, 80)}${fixed.length ? `  修复版本: >=${fixed.join(", >=")}` : ""}`
      );
    }
  }
  console.log(`\n共 ${total} 个漏洞，涉及 ${affected.length} 个依赖${prodOnly ? "" : "（含 dev 依赖）"}`);
  process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
