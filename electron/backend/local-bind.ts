// 桌面端「云账号 → 本机使用」绑定（D-10 / FR-07）：
// 1) 在本地 SQLite 镜像最小身份行（User）供本地会话校验，复用同手机号/账号的既有本地用户；
// 2) 首次绑定把本地单机租户（local-store）的业务数据整体迁移到云端租户 ID，避免老数据“消失”；
// 3) 签发本地长期 Session（mode=LOCAL，绑定 storeId），断网时 authService.verifyToken 即可全功能使用。
// 凭据文件（safeStorage）与本地租户绑定持久化由 credential-service 负责，本模块不依赖 electron。
import crypto from "node:crypto";
import fs from "node:fs";
import { getPrisma, getRuntime } from "./runtime";
import { placeholderEmail } from "@/lib/account";
import { LOCAL_STORE_ID } from "@/lib/tenant-db";

export type LocalBinding = { userId: string; storeId: string };

export type CloudIdentity = {
  /** 云端账号 ID（写入离线凭据，用于联网复核） */
  userId: string;
  name: string;
  username?: string | null;
  phone?: string | null;
  /** 云端门店 ID：本机 SQLite 业务数据绑定的租户 ID */
  storeId: string;
  storeName: string;
  /** 本地会话过期时间（与离线凭据有效期对齐） */
  expiresAt: Date;
};

export type BindResult =
  | { ok: true; localToken: string; localUserId: string }
  | { ok: false; error: string };

export function readConfig(): Record<string, unknown> {
  const configFile = getRuntime().config.configFile;
  if (!configFile || !fs.existsSync(configFile)) return {};
  try {
    return JSON.parse(fs.readFileSync(configFile, "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function writeLocalBinding(userId: string, storeId: string): void {
  const configFile = getRuntime().config.configFile;
  if (!configFile) return;
  const cfg = readConfig();
  cfg.localBinding = { userId, storeId, boundAt: new Date().toISOString() };
  fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2), "utf8");
}

export function getLocalBinding(): LocalBinding | null {
  const b = readConfig().localBinding as { userId?: string; storeId?: string } | undefined;
  return b?.userId && b?.storeId ? { userId: b.userId, storeId: b.storeId } : null;
}

type RawTx = {
  $queryRawUnsafe: <T = unknown>(query: string, ...values: unknown[]) => Promise<T>;
  $executeRawUnsafe: (query: string, ...values: unknown[]) => Promise<unknown>;
};

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * 首次绑定：把 SQLite 中所有含 storeId 列的表从 local-store 迁到云端租户 ID。
 * 通过 sqlite_master / PRAGMA 动态枚举，新增业务表自动覆盖，避免手工维护表清单。
 */
async function migrateLocalStoreRows(
  tx: RawTx,
  toStoreId: string,
  storeName: string
): Promise<void> {
  const tables = await tx.$queryRawUnsafe<Array<{ name: string }>>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations'"
  );
  for (const { name } of tables) {
    const columns = await tx.$queryRawUnsafe<Array<{ name: string }>>(
      `PRAGMA table_info(${quoteIdent(name)})`
    );
    if (!columns.some((c) => c.name === "storeId")) continue;
    const table = quoteIdent(name);
    if (name === "StoreSettings") {
      await tx.$executeRawUnsafe(
        `UPDATE ${table} SET "storeId" = ?, "storeName" = ? WHERE "storeId" = ?`,
        toStoreId,
        storeName,
        LOCAL_STORE_ID
      );
    } else {
      await tx.$executeRawUnsafe(
        `UPDATE ${table} SET "storeId" = ? WHERE "storeId" = ?`,
        toStoreId,
        LOCAL_STORE_ID
      );
    }
  }
}

/**
 * 绑定本地库到云端租户并签发本地长期会话。
 * 绑定保护：本机已绑定其他 (userId, storeId) 时拒绝，避免两套门店数据混用。
 */
export async function bindLocalTenantToCloudStore(identity: CloudIdentity): Promise<BindResult> {
  const binding = getLocalBinding();
  if (binding && (binding.userId !== identity.userId || binding.storeId !== identity.storeId)) {
    return {
      ok: false,
      error: "本机已绑定其他账号或门店，不支持重复绑定；如需更换请先清除本机数据",
    };
  }

  const db = getPrisma();
  const localToken = crypto.randomBytes(32).toString("hex");
  const username =
    (identity.username ?? "").trim() ||
    (identity.phone ?? "").trim() ||
    `cloud-${identity.userId}`;

  try {
    const localUserId = await db.$transaction(async (tx) => {
      // 1) 镜像最小身份行：同手机号/账号的既有本地用户直接复用（兼容单机老用户）
      const or: Array<{ username: string } | { phone: string }> = [{ username }];
      if (identity.phone) or.push({ phone: identity.phone });
      let user = await tx.user.findFirst({ where: { OR: or } });
      if (user) {
        user = await tx.user.update({
          where: { id: user.id },
          data: {
            name: identity.name,
            active: true,
            ...(identity.phone ? { phone: identity.phone } : {}),
          },
        });
      } else {
        user = await tx.user.create({
          data: {
            name: identity.name,
            username,
            email: placeholderEmail(username),
            emailVerified: true,
            phone: identity.phone ?? null,
            active: true,
          },
        });
      }

      // 2) 首次绑定迁移本地租户数据；同门店重复绑定只刷新店名
      if (!binding) {
        await migrateLocalStoreRows(tx, identity.storeId, identity.storeName);
      } else {
        await tx.storeSettings.updateMany({
          where: { storeId: identity.storeId },
          data: { storeName: identity.storeName },
        });
      }

      // 3) 保证绑定租户存在系统设置单例（业务页读取 StoreSettings 依赖它）
      const settings = await tx.storeSettings.findUnique({
        where: { storeId: identity.storeId },
        select: { id: true },
      });
      if (!settings) {
        await tx.storeSettings.create({
          data: { storeId: identity.storeId, storeName: identity.storeName },
        });
      }

      // 4) 签发本地长期会话（仅保留最新一枚，旧本地会话作废）
      await tx.session.deleteMany({
        where: { storeId: identity.storeId, mode: "LOCAL" },
      });
      await tx.session.create({
        data: {
          token: localToken,
          userId: user.id,
          storeId: identity.storeId,
          mode: "LOCAL",
          expiresAt: identity.expiresAt,
        },
      });
      return user.id;
    });

    writeLocalBinding(identity.userId, identity.storeId);
    return { ok: true, localToken, localUserId };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "本机已存在相同手机号或账号的本地用户，绑定冲突，请先清理本机数据" };
    }
    return { ok: false, error: `本机数据绑定失败：${message}` };
  }
}
