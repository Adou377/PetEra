// 通用 DTO 序列化：把 Prisma 查询结果转为可安全经 IPC 传输的纯数据。
// 规则：
//   Date（原型 Date） → 原样保留（Electron IPC 结构化克隆原生支持 Date，组件可直接调用日期方法）
//   Decimal（含 toNumber() 的数值对象） → number
//   其余对象/数组递归；string/number/boolean/null/undefined 原样返回
export function toSerializable<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object" || value instanceof Date) {
    return value; // Date 对象与原始值原样返回
  }
  if (Array.isArray(value)) {
    return value.map((item) => toSerializable(item)) as unknown as T;
  }
  const obj = value as Record<string, unknown>;
  // Prisma Decimal（Decimal.js）：存在 toNumber 数值方法
  const toNumber = (obj as { toNumber?: unknown }).toNumber;
  if (typeof toNumber === "function") {
    const num = (obj as { toNumber: () => unknown }).toNumber();
    if (typeof num === "number") return num as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    out[key] = toSerializable(obj[key]);
  }
  return out as unknown as T;
}