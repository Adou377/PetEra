// IPC 分发器：信道注册表 = 白名单。渲染进程信封 { args, token } 解包 → 鉴权 → 调用 handler。
// P1-E：支持细粒度权限点（permission），BOSS 恒通过；STAFF 需 UserPermission 含该 key。
// P1-E：写操作信道（POST 语义白名单）成功返回后统一写审计日志（独立事务，不随业务回滚）。
import { ipcMain } from "electron";
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/contract/auth";
import type { AuditLog } from "@/generated/prisma/client";

export type Role = "BOSS" | "STAFF";
export type Ctx = {
  userId: string | null;
  role: Role | null;
  /** 当前用户拥有的权限点（STAFF 从 UserPermission 加载；BOSS 为全部权限点，恒通过） */
  permissions: string[];
  /** 请求信封携带的会话 token（供 auth:getSession / signOut 等 handler 读取） */
  token: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Handler<A = any, R = unknown> = (args: A, ctx: Ctx) => R | Promise<R>;

type Spec = {
  auth: boolean;
  role?: Role;
  permission?: string;
  handler: Handler;
};

const registry = new Map<string, Spec>();

export function registerChannel(
  name: string,
  handler: Handler,
  opts: { auth?: boolean; role?: Role; permission?: string } = {}
): void {
  registry.set(name, { auth: opts.auth ?? true, role: opts.role, permission: opts.permission, handler });
}

// P1-E：写操作信道白名单（POST 语义，审计记录）。读信道（list/get/detail/search/catalog 等）不记录。
const WRITE_CHANNELS = new Set<string>([
  "auth:signIn",
  "auth:signOut",
  "member:create",
  "member:update",
  "member:addBalance",
  "member:createPet",
  "member:addVaccine",
  "member:updateVaccine",
  "member:deleteVaccine",
  "member:addDeworm",
  "member:updateDeworm",
  "member:deleteDeworm",
  "pos:settleOrder",
  "pos:settlePendingOrder",
  "pos:holdCreate",
  "pos:holdCancel",
  "inventory:createCategory",
  "inventory:createProduct",
  "inventory:stockIn",
  "inventory:stockOut",
  "inventory:wastage",
  "inventory:threshold",
  "inventory:status",
  "inventory:createStocktake",
  "inventory:updateStocktakeItem",
  "inventory:importStocktakeItems",
  "inventory:confirmStocktake",
  "inventory:cancelStocktake",
  "service:createCategory",
  "service:createService",
  "service:updateService",
  "service:updateStatus",
  "package:create",
  "package:toggleStatus",
  "order:refund",
  "appointment:create",
  "appointment:update",
  "appointment:checkIn",
  "boarding:createCage",
  "boarding:updateCageStatus",
  "boarding:checkIn",
  "boarding:checkOut",
  "settings:updateStore",
  "settings:updateBilling",
  "settings:staffCreate",
  "settings:staffToggle",
  "settings:updatePrefs",
  "settings:updateMemberRules",
  "settings:staffPermissionsSet",
  "reminder:markDone",
  "reminder:dismiss",
  "reminder:scan",
  "shift:open",
  "shift:close",
  "finance:addExpense",
  "finance:deleteExpense",
  "marketing:createCouponTemplate",
  "marketing:toggleCouponTemplate",
  "marketing:issueCoupon",
  "marketing:claimCoupon",
  // 数据存储：备份/恢复/备份目录设置
  "storage:backup",
  "storage:restore",
  "storage:chooseBackupDir",
  "storage:resetBackupDir",
]);

// 从入参中提取常见业务 id 作为审计 targetId（脱敏，不含手机号明文）
function extractTarget(args: unknown): { targetType: string | null; targetId: string | null } {
  if (!args || typeof args !== "object") return { targetType: null, targetId: null };
  const a = args as Record<string, unknown>;
  const idKey =
    ["memberId", "productId", "orderId", "serviceId", "packageId", "appointmentId", "boardingId",
     "stocktakeId", "petId", "userId", "templateId", "couponId", "shiftId"]
      .find((k) => typeof a[k] === "string") ?? "id";
  const raw = a[idKey];
  const id = typeof raw === "string" ? raw : null;
  if (!id) return { targetType: null, targetId: null };
  return { targetType: idKey, targetId: id.slice(0, 64) };
}

// 入参摘要：转成人类可读的中文 key=value 短句（不是 JSON），脱敏手机号/密码
const SUMMARY_KEY_LABELS: Record<string, string> = {
  memberId: "会员", petId: "宠物", orderId: "订单", productId: "商品",
  serviceId: "服务", packageId: "套餐", appointmentId: "预约",
  boardingId: "寄养", cageId: "笼位", stocktakeId: "盘点",
  userId: "员工", templateId: "券模板", couponId: "优惠券", shiftId: "班次",
  categoryId: "分类", amount: "金额", qty: "数量", quantity: "数量",
  price: "价格", standardPrice: "标准价", costPrice: "成本价", retailPrice: "零售价",
  method: "方式", status: "状态", note: "备注", remark: "备注", name: "名称",
  phone: "手机号", date: "日期", startAt: "开始", endAt: "结束",
  reason: "原因", type: "类型", code: "编号", threshold: "阈值",
  currentDir: "当前目录",
  balance: "余额", discount: "优惠", actualAmount: "实付",
  totalAmount: "总额", deposit: "押金", size: "规格", brand: "品牌",
  spec: "规格", barcode: "条码", content: "内容", title: "标题",
};

// 值格式化：布尔/金额/cuid 长串/枚举
function formatSummaryValue(key: string, v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "是" : "否";
  if (typeof v === "number") {
    if (/amount|price|cost|balance|deposit|total/i.test(key)) return `${v} 元`;
    if (/qty|quantity|count|threshold/i.test(key)) return `${v}`;
    return String(v);
  }
  let s = String(v);
  if (s === "***") return "***";
  // cuid 形如 clxxx... 长度 >20 的截断
  if (s.length > 20 && /^[a-z0-9]{20,}$/i.test(s)) return `${s.slice(0, 8)}…`;
  if (s.length > 40) s = s.slice(0, 40) + "…";
  return s;
}

function summarizeArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const a = args as Record<string, unknown>;
  const parts: string[] = [];
  for (const [k, v] of Object.entries(a)) {
    if (k === "token" || k === "password") continue;
    if (k === "phone" || /phone|mobile/i.test(k)) {
      parts.push(`手机号: ***`);
      continue;
    }
    if (v === null || v === undefined || v === "") continue;
    if (typeof v === "object") continue; // 跳过嵌套对象/数组，避免摘要过长
    const label = SUMMARY_KEY_LABELS[k] ?? k;
    const formatted = formatSummaryValue(k, v);
    if (formatted) parts.push(`${label}: ${formatted}`);
  }
  const s = parts.join("，");
  return s.length > 200 ? s.slice(0, 200) + "…" : s;
}

/**
 * 安装监听。verify 由调用方注入（主进程 better-auth 校验 token）。
 */
export function setupIpc(verify: (token: string) => Promise<SessionUser | null>): void {
  for (const [name, spec] of registry) {
    ipcMain.handle(
      "app:" + name,
      async (_event, envelope: { args?: unknown; token?: string } | undefined) => {
        const args = envelope?.args;
        const token = envelope?.token ?? "";
        const ctx: Ctx = { userId: null, role: null, permissions: [], token };
        try {
          if (spec.auth) {
            const user = await verify(token);
            if (!user) throw new Error("未登录或会话已过期");
            ctx.userId = user.id;
            ctx.role = user.role;
            // P1-E：细粒度权限（BOSS 恒通过；STAFF 需对应权限点）
            if (spec.permission) {
              if (user.role === "BOSS") {
                ctx.permissions = ["*"];
              } else {
                const rows = await prisma.userPermission.findMany({
                  where: { userId: user.id },
                  select: { permissionKey: true },
                });
                ctx.permissions = rows.map((r) => r.permissionKey);
                if (!ctx.permissions.includes(spec.permission)) {
                  throw new Error("无权限执行此操作");
                }
              }
            }
            if (spec.role && user.role !== spec.role) {
              throw new Error("无权限执行此操作");
            }
          }
          const result = await spec.handler(args, ctx);
          // P1-E：审计（写操作成功返回后独立记录，失败不回滚；读信道不记录）
          if (spec.auth && WRITE_CHANNELS.has(name)) {
            const { targetType, targetId } = extractTarget(args);
            const entry = {
              userId: ctx.userId ?? undefined,
              action: name,
              targetType,
              targetId,
              summary: summarizeArgs(args) || undefined,
            } as Omit<AuditLog, "id" | "createdAt">;
            void prisma.auditLog
              .create({ data: entry })
              .catch(() => {
                /* 审计失败不影响业务 */
              });
          }
          return result;
        } catch (e) {
          // Error 经 IPC 序列化回渲染进程 → invoke reject（保留 message）
          throw e instanceof Error ? e : new Error(String(e));
        }
      }
    );
  }
}
