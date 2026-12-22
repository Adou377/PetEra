// 演示数据重置工具库：可复现随机数、金额换算、行分摊、日期与 ID 生成
let rngState = 20260101;
export function rnd(): number {
  rngState |= 0;
  rngState = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function chance(p: number): boolean {
  return rnd() < p;
}
export function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(rnd() * arr.length)] as T;
}
export function randInt(min: number, max: number): number {
  return min + Math.floor(rnd() * (max - min + 1));
}
/** 加权抽样：weights 与 items 等长 */
export function pickW<T>(items: readonly T[], weights: readonly number[]): T {
  const total = weights.reduce((s, w) => s + w, 0);
  let x = rnd() * total;
  for (let i = 0; i < items.length; i++) {
    x -= weights[i] as number;
    if (x <= 0) return items[i] as T;
  }
  return items[items.length - 1] as T;
}
/** 近似正态（均值 mean，标准差 sd，截断非负） */
export function gauss(mean: number, sd: number, min = 0): number {
  const u = Math.max(rnd(), 1e-9);
  const v = rnd();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.max(min, mean + z * sd);
}

export const toCents = (yuan: number): number => Math.round(yuan * 100);
export const toYuan = (cents: number): number => Math.round(cents) / 100;
/** 按权重把总额（分）分摊到各行，余数补给最大行，合计严格等于总额 */
export function allocateCents(total: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum <= 0) {
    const even = Math.floor(total / n);
    const out = Array.from({ length: n }, () => even);
    out[n - 1] = total - even * (n - 1);
    return out;
  }
  const raw = weights.map((w) => Math.floor((total * w) / sum));
  let left = total - raw.reduce((s, r) => s + r, 0);
  const order = weights.map((w, i) => [w, i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    raw[i] = (raw[i] as number) + 1;
    left--;
  }
  return raw as number[];
}

export const DAY = 24 * 60 * 60 * 1000;
export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY);
}
export function addMonths(d: Date, months: number): Date {
  const day = d.getDate();
  const x = new Date(d.getTime());
  x.setDate(1);
  x.setMonth(x.getMonth() + months);
  const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(day, last));
  return x;
}
export function datePart(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
export function atHour(d: Date, hour: number, minute = 0): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, 0, 0);
  return x;
}
export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// ---- ID 生成（本地模拟即可，无需 cuid 格式）----
const idCounters = new Map<string, number>();
export function genId(prefix: string): string {
  const n = (idCounters.get(prefix) ?? 0) + 1;
  idCounters.set(prefix, n);
  return `${prefix}_${n}`;
}
// ---- 单号生成（日期 + 当日序号）----
const noCounters = new Map<string, number>();
const noSeen = new Set<string>();
export function genNo(prefix: string, d: Date): string {
  const key = `${prefix}${datePart(d)}`;
  const n = (noCounters.get(key) ?? 0) + 1;
  noCounters.set(key, n);
  const no = `${key}${String(n).padStart(3, "0")}`;
  if (noSeen.has(no)) {
    console.error(`⚠️ 单号重复：${no}（prefix=${prefix}，当日已生成 ${noCounters.get(key)} 个）`);
  }
  noSeen.add(no);
  return no;
}
