# 宠纪 PetEra · 开发者手册

> 面向开发者（店主本人）的项目使用手册，不是给操作员的用户手册。
> 本文档回答三个问题：**这个项目长什么样**、**每个功能怎么用/怎么实现**、**上线前还要做什么**。
> 适用版本：2026-12-31（桌面单机 + 云端多租户联网双形态；无许可 / 订阅 / 付费墙）。

***

## 目录

1. [项目总览](#1-项目总览)
2. [运行时架构](#2-运行时架构)
3. [代码约定（新增功能必须遵守）](#3-代码约定新增功能必须遵守)
4. [开发环境与运行](#4-开发环境与运行)
5. [数据模型速览](#5-数据模型速览)
6. [功能手册（按模块）](#6-功能手册按模块)
7. [核心业务口径](#7-核心业务口径)
8. [验证与自检](#8-验证与自检)
9. [上线前检查清单](#9-上线前检查清单)
10. [已知缺口与明确不做](#10-已知缺口与明确不做)

***

## 1. 项目总览

**宠纪 PetEra** 是面向宠物店的经营管理系统，覆盖：收银、会员与宠物档案、服务、商品库存、套餐、寄养、预约、员工名册与提成、支出管理、经营看板、营销优惠券、智能提醒，以及桌面本地备份与云端多租户数据合规。

| 项    | 值                                                                      |
| ---- | ---------------------------------------------------------------------- |
| 产品形态 | **双形态**：Electron 桌面单机版（离线全功能，单店单老板）+ 云端联网版（浏览器 `/cloud`，多租户 / 多老板 / 多门店；桌面端也可切云端门店） |
| 商业模式 | 免费使用，无许可 / 订阅 / 付费墙；云端多租户不涉及收费门禁 |
| 渲染层  | Next.js 16.3（桌面端静态导出走 `app://`，无 HTTP 服务；`/cloud`、`/download`、`/legal/*` 由 `next dev` 或静态托管提供） |
| 主进程  | Electron 44，`electron/backend/*` 执行业务；云端 HTTP API 复用同一套 handler 与注册表 |
| 数据库  | 桌面端 SQLite/libSQL（`userData/petmanager.db`，Prisma 7 `@prisma/adapter-libsql`）；云端 PostgreSQL（`@prisma/adapter-pg`，含 RLS） |
| 认证   | 桌面：better-auth 本地账号（密码 bcrypt，本地会话 7 天）；云端：手机号 + 短信验证码 / 密码（bcrypt，云端会话 30 天，多店先发 10 分钟临时令牌）；桌面云端会话与离线凭据经 Electron `safeStorage` 加密 |
| UI   | React 19.2.8（锁定版本）+ Tailwind v4 + shadcn 风格自封装组件 + Base UI + motion + lucide-react + sonner |
| 主题   | 浅 / 深 / 跟随系统 + 品牌色（预置色板 / 自定义 HEX），CSS 变量派生 + View Transition 圆形扩散动效 |
| 测试   | 自研运行器 `npm test`（单测 + e2e）；UI 实测走真实 Electron + CDP；云端有 `test:cloud-pg` / `test:desktop-cloud` |

当前文档与计划（2026-12-31）：

- `README.md`：项目总览、双形态运行、云端本地联调、部署与脚本速查
- `docs/组件复用规则.md`：UI 组件复用强制规则（**写任何 UI 前必读**）
- `docs/plans/多租户联网版与账号体系PRD.md` / `docs/plans/多租户联网版分阶段实施计划.md`：云端多租户设计与执行记录
- `docs/plans/全量功能点审计报告.md`：业务模块全量审计与修复记录（P0/P1/P2 已关闭）
- `docs/plans/明暗主题切换动效方案.md`：主题切换两段式动效与实测记录
- `docs/合规/个人信息合规与数据通道清单.md`、`docs/部署/生产部署与上线检查.md`

***

## 2. 运行时架构

### 2.1 总体分层（双传输共用一套业务层）

```
UI 组件（src/components） / 页面（src/app）
   │ 调用 actions.ts wrapper（每个模块一个；部分页面调用 lib 内封装）
   ▼
src/lib/ipc/client.ts  invoke(channel, payload)
   ├─ 桌面 LOCAL / 云端的本地信道 → IpcTransport
   │      │ Electron preload（contextBridge）→ ipcRenderer.invoke("app:" + channel)
   │      ▼
   │  electron/src/ipc.ts  dispatcher：解包 → 鉴权 → 请求级租户上下文 → 幂等 → handler
   │
   └─ 云端 HTTP → HttpTransport（桌面端为 DesktopRouteTransport 混合路由）
          │ POST /api/app/<channel> + Bearer token（+ X-Op-Id）
          ▼
     src/lib/backend/http-api.ts  解包 → 云端会话鉴权 → runWithPgRls 单事务 → 幂等
          ▼
   electron/backend/<module>.ts  同一份注册表与 handler（zod 校验 → 业务 → toSerializable）
          │ 核心纯逻辑在 src/lib/*（ledger / boarding / commission / dashboard-core / reminders ...）
          ▼
   Prisma 取数：桌面 SQLite（local-store 租户） / 云端 PostgreSQL（tenantScopedPrisma + RLS）
```

关键点：桌面端与云端**不复制任何业务口径**，只在传输层（IPC / HTTP）与数据源（SQLite / PostgreSQL）上分离；云端 HTTP 入口拒绝桌面专属信道（`auth:*` 本地认证、`storage:*`、`cloud:issueOfflineCredential`）。

### 2.2 运行形态与传输路由

| 模式 | 渲染层加载 | 数据库 | 说明 |
| --- | --- | --- | --- |
| 桌面开发 `npm run electron:dev` | `next dev` @ localhost:3000 | `prisma/dev.db` | 正式业务可用；也可联调云端 |
| 桌面生产（打包后） | 静态导出产物 `renderer/` 经 `app://` 协议加载 | `userData/petmanager.db` | 无 HTTP 服务器，无演示数据 |
| 浏览器云端版 `npm run dev` + `/cloud` | Next 页面 | PostgreSQL（云端 HTTP API） | 必须联网；断网只读缓存、写操作禁用 |
| 云端 API `npm run cloud:start` | — | PostgreSQL（`dist/cloud/server.mjs`） | 与桌面端共用 handler 注册表 |

- `next.config.ts`：`output: "export"` + `trailingSlash` + `images.unoptimized`（桌面端无 server runtime；`app://` 协议见 `electron/src/main.ts` 的 `registerAppProtocol`）。
- **桌面端混合路由**（`src/lib/ipc/client.ts` 的 `DesktopRouteTransport`）：
  - `cloud:*`、`invitation:*`（`cloud:issueOfflineCredential` 除外）始终走 HTTP → 云端 API；
  - 选择「云端门店」后（`localStorage["petera.desktop.mode"] = CLOUD`），业务信道走 HTTP；`auth:*`、`storage:*`、`cloud:issueOfflineCredential` 仍走本地 IPC；
  - 未选模式或选「本机使用」（`LOCAL`）时，业务信道走本地 SQLite（IPC）。本地登录成功会强制置回 `LOCAL`。
- **云端 API 地址解析优先级**：`userData/config.json.cloudApiUrl` > 环境变量 `PETERA_CLOUD_API_URL` > 未打包开发默认 `http://127.0.0.1:3001`。打包产物未配置时云端信道明确报「未配置云端 API 地址」，不回落写本地库。
- preload（`electron/src/preload.ts`，esbuild 产出 `dist/electron/preload.cjs`）暴露 `window.desktop`：`isDesktop / platform / cloudApiUrl / api.invoke(channel, payload)`、`credential.*`（离线凭据 safeStorage）、`cloudSession.*`（云端会话 safeStorage）、`win.*`（自绘标题栏窗口控制与关闭协商）。
- **会话存储**：本地单机会话 token 存 `localStorage["pm.token"]`；浏览器云端 token 存 `sessionStorage["pm.cloud.token"]`（会话级）；桌面云端 token 经 `safeStorage` 加密存 `userData/cloud-session.enc`（重启恢复并在启动时向 `cloud:getSession` 复核，退出 / 失效 / 切换本机使用即清除）。`userData/config.json` 持久化 `betterAuthSecret`、`cloudApiUrl`、`localBinding`（本机绑定）。
- 浏览器直接访问 `/login` 只显示「请使用云端门店登录」，不提供本机账号登录 / 注册；本机注册与登录仅在桌面客户端可用（`isDesktopEnv()`）。
- 主进程单实例锁；`PM_USER_DATA` 可隔离 userData（e2e / 冒烟），`PM_SMOKE=1` 生产路径启动后短暂自检退出。

### 2.3 启动链

**桌面端启动链**（`electron/backend/startup.ts`，仅本地 SQLite 模式执行）：

1. 启动期短信配置校验（桌面单机不发短信，`allowMissingProvider: true` 豁免缺省 provider）
2. 数据库迁移（`src/lib/db/migrate.ts`，等价 migrate deploy；`prisma/migrations` 随产物装配）
3. 引导数据（`src/lib/db/seed.ts`：系统设置单例；**注册制下不预置账号**）
4. 智能提醒扫描（`src/lib/reminders.ts`，幂等）
5. 过期券 / 过期套餐状态同步（`syncExpiredCoupons` / `syncExpiredPackages`，幂等）

**云端 API 启动**（`scripts/cloud-server.ts` → `dist/cloud/server.mjs`）：

1. `assertSmsConfig()`：生产环境缺省 / `local-mock` / `ALLOW_SMS_MOCK=true` / `aliyun-sms` / 缺 PNVS 凭据均 fail-fast 拒绝启动
2. 运行时数据源锁定 PostgreSQL（`CLOUD_APP_DATABASE_URL` 优先，兼容 `CLOUD_DATABASE_URL`）
3. 监听 `HOST:PORT`（默认 `127.0.0.1:3001`），暴露 `GET /api/health` 与 `POST /api/app/<channel>`
4. 启动日终对账调度器（`startReconciliationScheduler`：默认启动后 5 分钟首次执行、此后每 24 小时；`RECONCILE_ENABLED` / `RECONCILE_INTERVAL_MS` / `RECONCILE_INITIAL_DELAY_MS` 可调）

### 2.4 租户隔离、幂等与离线降级

- **租户上下文**（`src/lib/request-context.ts`，AsyncLocalStorage）：`storeId` 只能来自服务端会话；请求体 / 查询里的 `storeId` 一律忽略。缺上下文时 `requireStoreId()` 直接抛错，不回退默认租户（仅桌面 `LOCAL` 模式在无上下文时绑定 `local-store`）。
- **应用层**：`src/lib/tenant-db.ts` 的 `tenantScopedPrisma` 是唯一拦截点，读写强制注入 / 覆盖 `storeId`（含嵌套 create / createMany / upsert / connectOrCreate）；`lint:tenant`（`scripts/check-tenant-context.cjs`）静态守卫禁止裸查询与请求体读取 `storeId`。
- **数据库层**：云端已鉴权请求经 `runWithPgRls`（`src/lib/db/pg-rls.ts`）包进单个 PG 事务，首句 `set_config('app.store_id', $1, true)`（事务级），业务查询复用同一事务客户端；云端打包用 `pg-prisma-stub`，未绑定事务的业务查询直接抛错。39 张表（37 张业务表 + `LocalImportJob` / `LocalImportChunk` 两张迁移暂存表）已启用 `ENABLE + FORCE ROW LEVEL SECURITY`。免登录信道（注册 / 邀请 / 找回密码等）由 handler 自行管理事务与 RLS。
- **幂等**（`src/lib/idempotency.ts`，`OperationIdempotency(storeId, opId)` 唯一约束）：资金 / 库存类写信道由分发器统一包装；相同 `opId` 重复提交只执行一次（并发等待首次结果，失败删除占位允许重试）；桌面端 `opId` 由 `src/lib/op-id.ts` 生成并在失败时释放复用。
- **云端断网降级**（`src/providers/offline-provider.tsx` + `src/lib/offline-cache.ts`）：`CLOUD` 模式断网时禁用写操作入口并提示「联网后可用」；仅允许从按 `storeId` 分区的 localStorage 只读快照读取白名单查询信道（门店设置、会员、商品目录、看板等），写操作不缓存不排队。桌面 `LOCAL` 模式不受断网影响。
- **桌面「本机使用」离线凭据**（`electron/backend/credential-service.ts` / `local-bind.ts` / `binding-verify.ts`）：云账号登录后调用 `cloud:issueOfflineCredential` → 主进程向云端 `cloud:getSession` 复核 → 镜像本地身份行、首次绑定把 `local-store` 旧数据迁到云端租户 ID、签发本地长期 Session 与 safeStorage 离线凭据（HMAC-SHA256，有效期 365 天）；本机已绑定其他 `(userId, storeId)` 时拒绝重复绑定。本地会话校验联网时会复核绑定（账号 / 成员 / 门店状态，成功缓存 5 分钟、失败 30 秒；5xx 或网络不可达不误清凭据）。
- **单机数据一次性导入云端**（`electron/backend/local-import-export.ts` / `tenant-import.ts` / `credential-service.ts` / `cloud-auth.ts` / `src/lib/contract/tenant-import*.ts`）：设置 → 云端迁移（仅桌面端 + 空门店，本机一行只可导入一次）。本机侧 `local:importStatus/Begin/Chunk/Finish` 走桌面专属 IPC（`isDesktopLocalChannel` 放行、`http-api` `DESKTOP_ONLY_CHANNELS` 拒绝），只读本机 SQLite 生成清单（35 张业务表按外键依赖序 + `StoreSettings` 白名单字段 + 关键汇总指标）与 ≤512KB 分片；云端侧 `tenant:importPrecheck/Start/Chunk/Commit` 走 HTTP，`LocalImportJob/LocalImportChunk`（带 RLS）暂存分片，commit 在 HTTP 外层 PG RLS 事务内校验空店/未导入（锁 `Store` 行）、逐行字段白名单与枚举白名单校验、汇总对账，按序 `createMany`、`StoreSettings` 与 `Store.name` 原地更新、写 `LOCAL_IMPORT` 审计、吊销 `UpgradeDeviceKey`、清理暂存、`scanReminders` 重建提醒；`tenant:importCommit` 接入幂等白名单（同 opId 重放返回首次结果）。不导入身份表/会话/审计/`OperationIdempotency`/`Reminder`（重建）；成功只在本机 `config.json` 写 `localImport` 并删除 `upgrade-key.enc`，不删本机数据。**一键升级免登录**：`issueFromCloudSession` 绑定本机时顺带调 `cloud:issueUpgradeKey` 签发设备凭据（明文 safeStorage 存 `upgrade-key.enc`，库内只存 SHA-256）；LOCAL 模式点击迁移由主进程 IPC `upgrade:token` 调 `cloud:exchangeUpgradeKey` 换 15 分钟短会话（`src/lib/upgrade-token.ts` 仅内存覆盖 Bearer）；凭据缺失/失效回退 `CloudIdentityForm variant="upgrade"` 登录验证；改密（`cloudResetPassword`）会吊销该用户设备凭据。

***

## 3. 代码约定（新增功能必须遵守）

### 3.1 三层四件套（新增一个业务能力必须齐全）

```
1. src/lib/ipc/channels.ts        加 Channel.xxx 常量（"module:action"）
2. src/lib/contract/<module>.ts   契约类型 + zod schema（渲染层与主进程/HTTP 共享）
3. electron/backend/<module>.ts   handler（zod safeParse + try/catch + toSerializable）
4. electron/backend/register.ts   registerChannel(Channel.xxx, handler, { auth? })
   + src/app/(app)/<module>/actions.ts  wrapper（页面 import 它，不直接调 invoke）
```

缺一不可；云端 HTTP 通过同一份注册表自动复用，无需另写接口。

### 3.2 硬性规范

- **金额一律整数分运算**（`toCents / toYuan`，`src/lib/format.ts` 等），落库 Decimal / Int 口径按字段注释，UI 用元展示。
- **handler 返回前必须 `toSerializable()`**（`electron/backend/serialize.ts`：DateTime→ISO、Decimal→number），不得直接返回 Prisma 原始对象。
- **所有入参 zod（v4）校验**；错误结构 `{ ok: false, error: string }` 或 `{ error: string }`；状态字段直写库必须过 zod enum。
- **多步写用 `prisma.$transaction`**；并发的库存扣减用条件 `updateMany`（`where stock >= quantity`），入库 / 回库一律原子 `increment`，禁止读改写；`StockLog.quantity` 记实际变动量。
- **日期输出一律本地自然日 `yyyy-MM-dd`**（`formatLocalDate` / `dateKey`），禁止 `toISOString().slice(0,10)`（本地零点转 UTC 会退一天）。
- **租户与鉴权**：`storeId` 只能来自 `ctx` / 会话；业务读写走 `tenantScopedPrisma` 或带 `ctx` 的查询，不读请求体 `storeId`，不写裸查询（`npm run lint:tenant` 会拦）。
- **分页**：统一返回 `{ items, total }`，前端用 `Pagination` + `usePageSize`，禁手写；切换筛选维度时页码重置为 1。
- **写操作按实际影响行数返回**：`updateMany` 后检查 `count`，不能无条件假成功。
- 业务单号用 `generateNo(prefix)`（`ledger.ts`）。
- 结算核心唯一入口 `settleOrderTx`（`src/lib/ledger.ts`）：普通购物车传 lines，待结算单额外传 `orderId`；**触碰结算链路必须回归**。
- 纯函数内核保持零依赖（不得引入 `server-only` / `prisma` / `node:*`），以便客户端、主进程与单测共用：如 `boarding-days.ts`、`appointment-conflict.ts`、`dashboard-core.ts`、`commission.ts`、`staff.ts`、`coupon-display.ts`。
- **SQLite 限制**：不支持 `String[]` 标量列表（用关联表或 Json）；给已有表加必填列必须带默认值或先加可空列。改库结构一律走 Prisma migration，不手改 `src/generated/prisma` 与 `src/lib/db/migrate.ts`。
- **UI 代码必读 `docs/组件复用规则.md`**：弹窗按场景选型（表单 `Dialog` / 危险确认 `ConfirmDialog` / 单行输入 `PromptDialog` / 动态表单 `DynamicFormDialog` / 侧滑 `Sheet`），禁止 `window.confirm/alert/prompt`，轻提示统一 `toast`；新建通用组件必须登记清单。
- 注释用中文，说明业务规则与口径；写 UI 前先查 `src/components/ui` 与 `layout`，扩展优于新建。

### 3.3 账号与员工模型

- **桌面单机**：登录账号只有老板（`User` 承担认证职责，登录后拥有全部业务功能）；员工是 `Staff` 员工名册（不参与登录）。老板不创建 `Staff` 记录，老板自单的 `staffId` 为空。
- **云端多租户**：同一手机号账号可属于多家门店（`StoreMember`，角色 `OWNER`），只有 OWNER 可进入门店；门店至少保留一名 OWNER，且禁止移除自己。成员变更 / 邀请 / 切店 / 导出删除均写 `AuditLog`。
- **员工三态**：在职 `ACTIVE` / 已停用 `INACTIVE` / 已离职 `RESIGNED`，唯一判定在 `src/lib/staff.ts` 的 `staffStatus`（`leaveDate` 非空即离职）。停用与离职员工不再出现在开单 / 预约 / 寄养的人员选择中（按 `active=true` 过滤），历史数据保留姓名。
- **员工不删除**；离职自动生成离职月提成草稿结算单（幂等）；撤销离职清空 `leaveDate / leaveReason / leaveNote` 并恢复 `active=true`。
- 无许可 / 付费墙写门禁，也无细粒度权限点；云端仅区分 OWNER 成员关系，不提供店员登录。

***

## 4. 开发环境与运行

### 4.1 常用命令

```bash
npm install
npm run prisma:generate:sqlite   # 生成桌面 SQLite Client
npm run prisma:generate:cloud    # 生成云端 PostgreSQL Client
npm run prisma:generate:all

# 桌面端开发（next dev + esbuild 主进程 + Electron）
npm run electron:dev

# 桌面端改 schema（CLI 场景，.env.local 的 DATABASE_URL 指向 prisma/dev.db）
npx prisma migrate dev --name x
npx prisma validate

# 云端本地联调（PostgreSQL 17 + 云端 API + Next 页面，详见 README）
docker compose up -d postgres
npm run prisma:cloud -- migrate deploy
npm run cloud:start              # cloud:build + 启动 dist/cloud/server.mjs（127.0.0.1:3001）
npm run dev                      # 另一个终端，打开 /cloud
npm run cloud:serve              # 只启动已构建产物，不重新打包

# 演示数据
npm run seed:demo                # 清空业务表（保留账号与设置）并重灌近两年模拟数据
npm run seed:demo:verify         # 数据一致性校验

# 质量检查
npm run lint                     # eslint + lint:button + lint:tenant
npx tsc --noEmit
npm run build                    # Next 静态导出（out/）
npm run cloud:build              # 云端 API 打包（锁定 PG Client，不含 SQLite）
npm run esbuild:electron         # 桌面主进程打包
npm run electron:prepare         # 装配 dist/app
npm run build:win                # 五目标打包：win / win-arm64 / mac-intel / mac-arm / mac-universal / all
```

### 4.2 登录与账号规则

| 场景 | 规则 |
| --- | --- |
| 桌面本机注册 | 首次安装后登录页默认落「注册」Tab；**手机号（11 位）或邮箱 + 密码（≥6 位）+ 昵称**；账号仅写本地 SQLite（User + credential Account 同事务，事务内二次判重）；**登录页要求首次注册时在线（`navigator.onLine`），断网提示「首次注册需联网」并禁止提交**；注册即签发会话，无需二次登录 |
| 桌面本机初始化限制 | 门店已初始化（存在 User）后 `register` 拒绝并返回「本店已初始化，请使用老板账号登录」；系统只保留老板一个登录账号，员工改为员工名册 |
| 桌面本机登录 | 手机号 / 邮箱 + 密码，本地 bcrypt 校验；better-auth 会话 7 天；断网可登录；浏览器端不可登录本机账号 |
| 桌面忘记密码 | 登录页「忘记密码」需联网走云端短信验证码（见 §6.1）；断网禁用并提示「重置密码需联网，请连接网络后重试」 |
| 云端注册 | 手机号 + 短信验证码 + 姓名 + 门店名 + 密码（≥8 位含字母与数字）+ 勾选协议；单事务建 User + Store + StoreMember(OWNER) + Account + Session + StoreSettings；重复注册返回「该手机号已注册，请直接登录」 |
| 云端登录 | 手机号 + 密码；多店账号先签发 10 分钟临时令牌（`storeId=null`，不能访问业务）再选店；正式会话绑定 `(userId, storeId)`，有效期 30 天 |
| 云端邀请 | 老板在设置页邀请手机号；邀请 30 天有效、不发验证码；受邀人用同手机号 + 短信验证码激活，激活后成为 OWNER |
| 云端忘记密码 | 11 位手机号 → 短信验证码（专用 `cloud:requestPasswordReset` 通道，校验账号已注册且未停用）→ 新密码 ≥8 位含字母数字；成功后吊销该用户全部会话 |

> 桌面端注册后端实现是纯本地写库（不访问云端），但产品在登录页加了「首次注册需联网」的交互闸门；修改前先确认产品意图，勿悄悄移除。

### 4.3 离线、备份与数据边界

- **桌面 LOCAL**：全部业务数据存本机 SQLite（生产 `userData/petmanager.db`），断网完整可用。设置 → 数据备份（`electron/backend/storage.ts`）提供数据目录 / 库信息展示、手动备份 / 恢复（`VACUUM INTO` 一致性快照）、备份目录自定义（持久化到 `StoreSettings.backupDir`）。
- **云端联网**：业务写操作必须联网；断网仅可查看已缓存只读快照，入口禁用（§2.4）。
- **桌面切云端门店**：`/login` →「云端门店登录 / 注册」或 `/cloud`；云端会话持久化（safeStorage）；选中「本机使用」触发 D-10 绑定（§2.4），绑定后断网可进入本机数据。
- **演示数据**：`npm run seed:demo` 会清空全部业务表（保留登录账号与系统设置），仅用于开发 / 演示，不要在生产 userData 上执行。生产启动 `demo: false`，只写系统设置单例。

***

## 5. 数据模型速览

双 Prisma schema 结构一致（各 50 个模型）：桌面端 `prisma/schema.prisma`（SQLite，生成到 `src/generated/prisma`），云端 `prisma/schema.cloud.prisma`（PostgreSQL，生成到 `src/generated/prisma-pg`）。桌面业务数据落在 `local-store` 租户 ID 下；云端按真实 `storeId` 隔离并叠加 RLS。

| 领域 | 模型 |
| --- | --- |
| 账号与租户 | `User` / `Session` / `Account` / `Verification` / `Store` / `StoreMember` / `StoreInvitation` / `OperationIdempotency` / `AuditLog` / `SmsCode` |
| 员工与提成 | `Staff` / `CommissionPeriod` / `CommissionPeriodItem` |
| 会员宠物 | `Member` / `BalanceLog` / `CardRefundLog` / `Pet` / `PetVaccine` / `DewormRecord` |
| 服务与商品 | `ServiceCategory` / `Service` / `ProductCategory` / `Brand` / `Supplier` / `Product` / `ProductSku` |
| 订单与资金 | `Order` / `OrderItem` / `PaymentRecord` / `RefundRecord` / `RefundItem` / `Expense` |
| 套餐 | `PackageType` / `PackageItem` / `Package` / `PackageRedemption` |
| 寄养与预约 | `Cage` / `Boarding` / `Appointment` |
| 进销存 | `ProductBatch` / `Stocktake` / `StocktakeItem` / `StockLog` |
| 营销 | `CouponTemplate` / `Coupon` |
| 运营 | `Reminder` / `StoreSettings` |

- 迁移目录：桌面 `prisma/migrations/`（启动自动应用）；云端 `prisma/migrations-cloud/`（含租户模型、39 张表 RLS 策略（37 张业务表 + 2 张迁移暂存表）、租户唯一约束迁移）。
- 关键口径与约束写在 schema 注释与 `src/lib/*` 内核中（如 `Order.waiveAmount`、`OrderItem.paidAmount / refundedAmount / refundedQuantity / commission*` 快照、`Package.orderId`、`PackageRedemption.redeemKind`、`ProductBatch.skuId`、`Reminder.refKey` 幂等键等）。改库结构一律走 prisma migration，不手改生成物。

***

## 6. 功能手册（按模块）

> 每个模块给出：**入口**（路由 + 主要组件）、**能力清单**、**信道**、**要点**。
> 「信道」常量见 `src/lib/ipc/channels.ts`；渲染层经 `src/app/(app)/<module>/actions.ts` 暴露（部分基础设施由 `src/lib/*` 直接封装）。

### 6.1 认证与账号

- 入口：桌面 `/login`（`src/app/(auth)/login/`、`src/components/auth/login-form.tsx`、`src/components/auth/forgot-password-dialog.tsx`）；云端 `/cloud`（`src/app/(auth)/cloud/`、`src/components/auth/cloud-auth-panel.tsx`）；顶栏账号菜单（切换门店 / 退出 / 新建会员等）。
- 信道：
  - 桌面：`authSignIn` `authSignOut` `authGetSession` `authRegister` `authCheckInitialized`（均 `auth: false`）
  - 云端：`cloudSendSmsCode` `cloudRegister` `cloudSignIn` `cloudSelectStore` `cloudGetSession` `cloudSignOut` `cloudRequestPasswordReset` `cloudResetPassword` `cloudIssueOfflineCredential` `cloudVerifyBinding`
  - 邀请 / 门店：`invitationPreview` `invitationSendCode` `invitationAccept` `ownerList` `ownerInvite` `ownerInviteList` `ownerInviteRevoke` `ownerRemove` `storeList` `storeCreate` `storeSwitch`
- 要点：
  - **桌面本机登录**：better-auth 本地账号密码登录（主进程 `auth-service.signIn` → `api.signInUsername`）；token 存 `localStorage["pm.token"]`；`verifyToken` 直查 session 表（token + 未过期 + 用户 active）。登录失败提示按分支：未注册 / 账号已停用 / 密码不正确。
  - **桌面注册**：`auth-service.register` 事务写 `User + Account`，事务内再 `user.count()` 防并发双注册；`User.email` 用占位 `placeholderEmail(account)`；仅门店未初始化可用；登录页要求首次注册在线（见 §4.2）。
  - **登录页**：云端浏览器入口 `/cloud` 卡片底部提供 `ClientDownloadEntry`（浏览器端专属的「下载桌面客户端」设计化入口，标题按系统识别平台，文案明确「云端门店 · 本机离线均可」，点击前往 `/download`，桌面端不渲染）；云端登录 / 注册双 Tab 切换由 `SizeTransition` 平滑过渡；桌面 `/login` 底部有「忘记密码？」。
  - **云端注册 / 登录 / 选店**：见 §4.2；`cloudGetSession` 每次校验成员仍为 ACTIVE OWNER 且门店 ACTIVE，被移除或停用立即失效。
  - **验证码**（`src/lib/sms-code.ts`）：10 分钟有效、5 次尝试上限、60 秒重发、IP 频控（HTTP 注入 `clientIp`，`CLOUD_TRUST_PROXY=true` 时采信 `X-Forwarded-For` 首段）、一次性消费；开发 `local-mock` 返回 `devCode`，生产仅 `aliyun-pnvs`（托管生成与核验，不存明文 / 哈希）。
  - **忘记密码（D-09）**：登录页弹窗必须联网，输入 11 位手机号 → `cloud:requestPasswordReset` 发专用验证码 → 校验验证码 + 新密码（≥8 位含字母与数字，两次一致）→ `cloud:resetPassword` 重置并吊销该用户全部会话。本地重置码文件流程已下线，相关 `authRequestPasswordReset` 等信道不存在。
  - **桌面云端持久登录**：云端 token 经 `safeStorage` 写 `userData/cloud-session.enc`，启动自动恢复并向 `cloud:getSession` 复核；退出、失效、切本机使用清除。
  - **本机使用（D-10）**：见 §2.4 与 §4.3。

### 6.2 收银台 POS（核心）

- 入口：`/pos`（`src/components/pos/`：`pos-page`、`catalog`、`cart-panel`、`settlement` 等；待结算载入策略在 `src/components/pos/load-pending-policy.ts`）。
- 能力：服务 / 商品 / 套餐目录（关键词搜索、多规格 SKU 选择）、会员查档与切换（顶栏 `Ctrl+K` 或收银台换人，共用同一查档面板）、购物车（Zustand `src/stores/pos-cart.ts`）、**混合支付**（微信 / 支付宝 / 现金 / 储值 / 押金）、会员三类折扣、**行级手动折扣 / 改价 + 整单抹零**、优惠券抵扣、**套餐购买与核销**、**挂单 / 预约签到 / 寄养离店统一为待结算单取单结算**、服务行销售员、电子小票、散客订单转会员。
- 信道：`posCatalog` `posStaffList` `posSearchMembers` `posGetMember` `posMemberPackages` `posMemberBoardings` `posSettleOrder` `posListPending` `posGetPending` `posPendingCreate` `posPendingCancel`；另外 `orderReceipt` `orderConvertToMember`（订单模块）。
- 要点：
  - 购物车是**内存态**，刷新即丢；未结账可挂单落库为 `PENDING Order`。
  - 待结算单载入策略唯一实现 `load-pending-policy.ts`：清单为空直接载入；已选会员 + 有清单 + 未载入其他单 → 先挂单再载入；否则覆盖清空需二次确认。
  - 挂单载荷共用 `toPendingLines`；列表显示折前明细合计，落库 `totalAmount` 为折后价（最终价 > 手动折扣 > 会员折扣）。
  - `PENDING` 单结算不得抹掉销售员：`staffId = input.staffId ?? 原单 staffId ?? null`。
  - 结算核心唯一入口 `settleOrderTx`（`src/lib/ledger.ts`）：普通购物车传 lines；待结算单额外传 `orderId`，更新原单并保留单号。事务内完成：折扣 → 券（与会员折扣互斥取更优）→ 抹零 → 储值 / 押金扣减 → 支付记录 → 库存条件扣减（FEFO 按规格）→ 套餐核销 → 电子小票快照。
  - 收银台可携带**寄养草稿**并与待结算单 / 购物车行合并，在结算事务内校验仍在住后关单放笼位、押金汇总抵充整单、多退合并为一笔余额流水（`settleWithBoardings`）。
  - 服务行可单独选择销售员（默认老板，用于提成）；商品、套餐、寄养费不计提成。提成规则在结算时冻结到订单行。

### 6.3 会员中心

- 入口：`/members`（`src/components/members/`：`member-list`、`member-detail-sheet`、`member-tabs`、`new-member-dialog`、`member-edit-form`、`member-assets`、`logs-panel` 等）。
- 能力：会员列表（卡片 / 表格视图，姓名 / 宠物名 / 手机号 / 微信号搜索 + 等级筛选，全量滚动）、新建 / 编辑（手机号唯一）、多宠物档案、**疫苗 / 驱虫记录增改删**、**储值**（本金 + 赠送金）、余额流水、资产（余额 / 累计优惠 / 优惠券）、**退卡**（余额退还 + 会员注销）、到期 / 权益状态。
- 信道：`memberList` `memberDetail` `memberCreate` `memberUpdate` `memberCreatePet` `memberAddBalance` `memberRefundPreview` `memberRefundCard` `memberAddVaccine` `memberUpdateVaccine` `memberDeleteVaccine` `memberAddDeworm` `memberUpdateDeworm` `memberDeleteDeworm`；查档 `memberLookup` `memberLookupByIds`（§6.17）。
- 要点：
  - **储值即会员**：会员等级由「单笔充值本金」判定并落库 `Member.memberLevel`；等级配置由 `StoreSettings.memberLevelConfig` 驱动（数量不限、至少 1 个，按门槛升序，`src/lib/member-level.ts`）；服务 / 商品 / 寄养费三类折扣，套餐按原价。
  - 有效期与权益为实时派生：有效期、到期提醒、余额为 0 暂停权益、仅余额全额支付才享权益、续费门槛、退卡规则（仅退本金 / 扣回已享折扣 / 手续费率）均在「会员与等级」配置。
  - 储值只写 `BalanceLog`（`RECHARGE` / `CONSUME` / `ORDER_REFUND` / `REFUND_CARD`，金额口径见 §7）；退卡写 `CardRefundLog` 并清零余额。
  - 会员详情资产 Tab 展示可用 / 已使用 / 已过期或作废优惠券；深链 `?member=<id>` 可直达详情。

### 6.4 订单中心

- 入口：`/orders`（`src/components/orders/orders-page.tsx` 等）。
- 能力：订单列表（全部 / 待结算 / 已支付 / 已退款 / 已取消，单号 / 姓名 / 手机号搜索，分页，CSV 导出当前筛选）、订单详情（明细 / 支付 / 退款 / 电子小票）、**行级部分退款**、**待结算单取消**、散客单转会员（`orderConvertToMember`）。
- 信道：`orderList` `orderDetail` `orderRefund` `orderCancelPending` `orderReceipt` `orderConvertToMember`。
- 要点：
  - 退款按明细行退数量 / 金额，`refundedAmount` / `refundedQuantity` 累计追踪，防超额；同一行支持多次部分退款。
  - 回滚：商品按退款数量精确回库（`RETURN_IN`，按规格回溯批次）；储值 / 押金抵充部分按累计比例退回余额，外付部分记为线下退还；**仅整单退完**才恢复支付记录与优惠券（未过期恢复 `AVAILABLE`，已过期恢复 `EXPIRED`）；每次退款写 `RefundRecord` / `RefundItem`。
  - 套餐退款按「订单 + 行退款张数」从该订单 ACTIVE 卡池精确作废（`Package.orderId`；`OrderItem.packageId` 只记首张卡）；核销后退款同步冲销 `PackageRedemption` 并返还次数，未过期的 `USED_UP` 卡恢复 `ACTIVE`。
  - `PENDING` 取消为 `CANCELLED`，不产生库存 / 资金副作用；`?order=<id>` 可深链打开详情。

### 6.5 服务管理

- 入口：`/services`（`src/components/services/services-page.tsx` 等）。
- 能力：服务分类、服务项目（标准价 / 时长 / **提成配置**：PERCENT 或 FIXED / 启停）。
- 信道：`serviceList` `serviceCategories` `serviceCreateCategory` `serviceCreateService` `serviceUpdateService` `serviceUpdateStatus`。
- 要点：提成规则在结算时快照到订单行（`OrderItem.commissionType / commissionRate / commissionFixed`），改比例不影响历史订单；下架后收银台与预约不可再选，历史订单不受影响。

### 6.6 库存管理

- 入口：`/inventory`（`src/components/inventory/`：`inventory-page`、`new-product-dialog`、`stock-op-dialog`、`batch-panel`、`stocktake-panel` 等）。
- 能力：商品主数据（分类 / 品牌 / 供应商 / 多规格 SKU / 进价 / 零售价 / 预警阈值 / 条码 / 状态）、**入库（可带批次）/ 出库 / 报损**、**批次管理与 FEFO 出库**、**库存盘点（按规格建行、支持 CSV 导入）**、临期（≤90 天）/ 过期提示、库存流水。
- 信道：`inventory*` 系列（`inventoryList` `inventoryCreateProduct` `inventoryUpdateProduct` `inventoryCreateCategory` `inventoryStockIn` `inventoryStockOut` `inventoryWastage` `inventoryThreshold` `inventoryStatus` `inventoryStockLogs` `inventoryCategories` `inventoryBrands` `inventoryCreateBrand` `inventorySuppliers` `inventoryCreateSupplier` `inventoryListBatches` `inventoryCreateStocktake` `inventoryUpdateStocktakeItem` `inventoryImportStocktakeItems` `inventoryConfirmStocktake` `inventoryCancelStocktake` `inventoryListStocktakes` `inventoryStocktakeDetail`）。
- 要点：
  - 品牌只用 `brandId` 关联 `Brand` 主数据；商品可多规格（`ProductSku`），总库存与 SKU 库存联动。
  - **批次必须有规格维度**：`ProductBatch.skuId` 可空（历史批次为 null）；入库按 `(productId, batchNo, skuId)` 定位；FEFO 按 `skuId` 过滤；退款回同规格批次；批次回溯索引 `productId + skuId`。
  - **库存原子变动**：条件 `updateMany` 扣减防超卖；入库 / 回库原子 `increment`，递增后回读作为 `StockLog.balanceAfter`，`StockLog.quantity` 记实际变动量。
  - **盘点必须同步批次**：Σ 批次数量 == 商品库存；盘盈加最早到期批次，盘亏按 FEFO 扣减（批次不为负，不足不扣）；无批次老数据不造批次；多条 `skuId` 行走规格维度，不汇总到商品再分摊；CSV 导入逐条报告 `skipped`，重复 / 歧义条码拒绝（扫总条码提示改扫规格条码）；`Stocktake.staffId` 恒为 null。
  - 出库按 FEFO（`expiryDate ASC`），批次余量不足报「库存不足」；盘点为 diff 调整，不做全量覆盖。
  - 库存 ≤ 预警阈值（阈值 > 0 且在售）生成库存预警提醒；库存恢复时自动清除该预警，再次跌破阈值会重新生成。

### 6.7 套餐管理

- 入口：`/packages`（`src/components/packages/`）。
- 能力：次卡（COUNT）/ 组合（COMBO）套餐类型、已售套餐、核销记录（按项目类型展示 `redeemKind`）；收银台购买与核销。
- 信道：`packageList` `packageCreate` `packageToggleStatus` `packageSold` `packageRedemptions` `packageFormData`。
- 要点：购买与核销必须绑定会员；购买为 `PACKAGE` 条目并逐张建 `Package` 卡，核销为 `PACKAGE_REDEMPTION` 行 + `PackageRedemption` 记录（必须带 `redeemKind`，取 `r.redeemKind ?? r.orderItem?.redeemKind`，两边都取不到不计额度）；套餐剩余次数分类型统计；核销率分母 = 总可核销次数（按次数不按张数）；核销退款必须冲销 `PackageRedemption`，重新结算清旧核销并把 `USED_UP` 卡恢复 `ACTIVE`；过期为 `EXPIRED`（启动 / 查询同步）。

### 6.8 员工名册

- 入口：`/settings/staff`（`src/components/settings/sections/staff-section.tsx`）。
- 能力：员工新增 / 编辑 / 停用 / **办理离职 / 恢复在职**，维护姓名、岗位、电话、入职日期、月底薪与备注；不创建登录账号、不分配权限。
- 信道：`settingsStaffList` `settingsStaffCreate` `settingsStaffUpdate` `settingsStaffToggle` `settingsStaffResign` `settingsStaffReinstate` `settingsStaffResignPreview`。
- 要点：
  - `Staff` 仅作为业务人员档案；老板不出现在名册中；底薪与入职日期仅录入展示，不做工资核算。
  - 三态判定唯一实现在 `src/lib/staff.ts` 的 `staffStatus`；`leaveDate / leaveReason / leaveNote` 为离职三字段。
  - **办理离职**：记录离职日期与原因 + 自动置 `active=false` + 自动生成离职月提成草稿结算单（同月已有单幂等复用）；校验离职日期不晚于今天、不早于入职日期、不得重复办理。
  - **撤销离职**：清空三字段并恢复 `active=true`。
  - **离职前预检**（`settingsStaffResignPreview`）：只提示不阻断，统计未发放提成结算单、在住寄养（`CHECKED_IN`）、未完成预约。
  - 历史数据不受影响；旧数据回填迁移 `20261228140000_staff_resign_backfill` 把「备注写明离职且已停用」的记录补成正式离职（备注原文保留）。

### 6.9 预约管理

- 入口：`/appointments`（`src/components/appointments/`）。
- 能力：预约日历、新建（服务 / 寄养）、状态流转、签到、取消。
- 信道：`appointmentList` `appointmentCreate` `appointmentUpdate` `appointmentCancel` `appointmentCheckIn` `appointmentFormData` `appointmentSearchMembers`。
- 要点：
  - 状态机唯一实现 `electron/backend/appointments.ts` 的 `ALLOWED_TRANSITIONS`：终态 `CANCELLED / COMPLETED` 不可改；`CHECKED_IN` 只能由签到产生；`CHECKED_IN → CANCELLED` 仅未生成待结算单时允许；`appointmentCancel` 与 `appointmentUpdate` 分开。
  - **落库前必校验**：宠物归属、员工档期、笼位档期、笼位实际入住（`CHECKED_IN` 也挡）；停用 / 离职员工不可指派；预约间为半开区间 `[start, end)`；笼位 vs 实际入住按本地自然日判定（`src/lib/appointment-conflict.ts`）；占用状态 `PENDING / CONFIRMED / CHECKED_IN`。
  - 服务预约签到 → 生成 `PENDING` 待结算单 → 收银台「待结算」取单结算；寄养预约签到 → `CHECKED_IN`（已到店待入住，`nextStep: "boarding_checkin"`），寄养入住时可带出预约信息。

### 6.10 寄养管理

- 入口：`/boarding`（`src/components/boarding/`）。
- 能力：笼位管理（大小 / 状态：空闲 / 占用 / 维修 / 挂牌日价）、入住（押金 / 日租 / 预期离店 / 喂食备注 / 紧急联系人 / 关联寄养预约）、周历、**离店登记**、费用预览、记录列表。
- 信道：`boardingList` `boardingCalendar` `boardingCheckIn` `boardingSummary` `boardingCages` `boardingCreateCage` `boardingUpdateCage` `boardingUpdateCageStatus` `boardingCheckInFormData` `boardingSearchMembers` `boardingCheckOutData` `boardingPreviewFee` `boardingRegisterCheckOut`。
- 要点：
  - **计费天数**唯一实现 `src/lib/boarding-days.ts` 的 `boardingDays()`：按本地自然日，当天入住当天离店 = 1 天，跨天 = 离店自然日 − 入住自然日 + 1，最少 1 天。
  - 离店结算有两种入口，核心原则「载入 ≠ 离店」：
    1. **离店登记**（`boardingRegisterCheckOut`）：填实际离店时间 / 手工减免 / 额外费用 → 同一事务内校验并生成只含 `BOARDING_FEE` 行的 `PENDING` 单、标记 `CHECKED_OUT`、记录 `discountAmount`（含会员寄养折扣）与 `totalFee`、释放笼位；幂等（已登记且原待结算单仍在时复用）；之后在收银台取单，可加洗护 / 美容 / 商品 / 套餐等附加消费，合并为同一张订单、同一次结算、一张小票。
    2. **收银台携带寄养草稿**：与购物车行 / 已载入待结算单合并，在 `settleWithBoardings` 事务内校验仍在住并逐只关单放笼位，失败整体回滚。
  - 押金在结算时按整单费用抵充（`DEPOSIT`），多退合并为一笔余额流水；寄养费享会员寄养折扣，套餐与附加消费按各自规则。
  - 笼位有在住宠物时不可改空闲 / 维修；寄养到期（预计离店前 1 天及当天）与离店登记满 1 天未结清进入提醒中心，结清自动完成。

### 6.11 经营看板

- 入口：`/dashboard`（`src/components/dashboard/`：`dashboard-page`、`kpi-card`、`charts`、`finance-panels`、`ops-panels`、`weekly-report-card`）。
- 能力：统计周期（今日 / 昨日 / 本周 / 上周 / 本月 / 上月 / 本季 / 本年 / 指定月 / 自定义，最长 366 天）与对比（环比 / 同比 / 不对比）；6 张 KPI 卡（营业额、现金收款、有效订单数、客单价、毛利率、净利）+ 利润构成比例条；趋势图（营业额 / 毛利 / 毛利率 / 单量 / 客单价 / 净利 / 现金收款）；收入结构 + 成本利润；会员分析（等级分布 / 新增 / 储值 Top10）；服务 / 商品销量 Top5；套餐核销率；人效与员工提成（与提成页同口径，可带周期跳转）；库存预警 / 临期过期；经营报告（周报等）与按周期导出商品销售汇总 CSV。
- 信道：`dashboardOverview` `dashboardExportGoods`。
- 要点：指标内核唯一实现 `src/lib/dashboard-core.ts`（纯函数，无 IO），取数聚合在 `src/lib/dashboard.ts`（`loadPeriodRows`）；看板 = 读（结果 + 归因 + 待办），支出管理 = 写，二者共用 `resolveRange` 与同一份内核，指标口径不得在别处重写。

### 6.12 支出管理（原「财务管理」）

- 入口：`/finance`（`src/components/finance/finance-page.tsx`）。
- 能力：**支出录入 / 删除**（类别：房租 / 水电 / 工资 / 采购 / 其他；金额、发生日期、备注）、按自然周期查看分类汇总与明细台账、**导出支出流水 CSV / 利润表 CSV**。
- 信道：`financeAddExpense` `financeListExpenses` `financeDeleteExpense` `financeProfitReport` `financeProfitDaily` `financeExportExpenses`。
- 要点：
  - 本页只负责「写」侧：**不再展示利润报表**（营业额 / 商品成本 / 利润 / 毛利率 / 客单价在经营看板看）；`financeProfitReport` / `financeProfitDaily` 仅服务于导出，数据源与看板完全同源（`dashboard-core`）。
  - **采购类支出不计入利润表**（商品成本已按 `OrderItem.costPrice` 快照扣过），只记非货品支出；计入利润的支出 = 台账合计 − 采购类 = 看板 `profit.expense`。
  - 房租 / 工资 / 水电标记为固定费用，用于看板保本线（固定支出 ÷ 毛利率）与覆盖月数等指标。

### 6.13 营销中心（优惠券）

- 入口：`/marketing`（`src/components/marketing/marketing-page.tsx`）。
- 能力：**优惠券模板**（满减 `FIXED_AMOUNT` / 折扣 `DISCOUNT`，门槛、发行量、每人限领、起止时间、上下架）、**发券**（必须绑定会员，单次最多 100 张，校验限领，生成券码、一键复制）、券列表（按券码 / 会员姓名 / 手机号搜索，模板 / 状态筛选，作废未使用券）、收银台可用券一键使用。
- 信道：`marketingListTemplates` `marketingCreateTemplate` `marketingToggleTemplate` `marketingIssueCoupon` `marketingListCoupons` `marketingCancelCoupon` `marketingMemberCoupons` `marketingClaimCoupon` `marketingPreviewCoupon`。
- 要点：
  - **发券不支持匿名**：券始终绑定会员（`Coupon.memberId` 必填）。
  - **券面值语义**：`FIXED_AMOUNT` 的 `value` 为元；`DISCOUNT` 的 `value` 为减免百分比（1–99），实算原价 × value/100（value=10 即 9 折）；券文案唯一实现 `src/lib/coupon-display.ts`，禁止各处拼「折」字；模板落库 FIXED 走 `toYuan(toCents(v))`，DISCOUNT 原样存百分比。
  - 券与等级折扣**互斥取更优**（防负价），门槛按折前原价；券使用条件 `updateMany` 防并发双花。
  - 模板停用只停止新发 / 新领，存量券在有效期内仍可核销；启动与列表查询时同步过期券；退款仅整单退完时恢复（过期则置 `EXPIRED`）。

### 6.14 提醒中心

- 入口：`/reminders`（`src/components/reminders/reminders-page.tsx`）；顶栏铃铛角标每 60 秒轮询待处理数，点击进入。
- 能力：五类提醒——**会员生日**（未来 7 天，按年）、**疫苗到期**（前 7 天至当天）、**寄养到期**（预计离店前 1 天及当天）、**寄养待结算**（登记离店后待结算单创建满 1 天未结清）、**库存预警**（在售商品库存 ≤ 阈值）；列表按状态筛选、标记完成 / 忽略、点击跳转对应对象、手动「立即扫描」。
- 信道：`reminderList` `reminderMarkDone` `reminderDismiss` `reminderScan`。
- 要点：引擎 `src/lib/reminders.ts`，`refKey` 幂等键（`type:refId[:年度]`），同一事项不重复生成；库存恢复自动清除库存预警（再次缺货重新生成），寄养待结算单结清自动完成对应提醒；提醒常开、无总开关（历史列 `StoreSettings.reminderEnabled` 保留但不再读取）；「完成 / 忽略」按影响行数返回，`count=0` 时回查状态说明原因。

### 6.15 员工提成

- 入口：`/commission`（`src/components/commission/`）。
- 能力：按自然周期（本月 / 上月 / 本季度 / 本年 / 指定月份 / 自定义起止，最长 366 天）查看提成概览与四张汇总卡（提成合计、服务实收、计提单数、参与员工数）；员工汇总 / 计提明细（筛选、搜索、导出全量 CSV）/ 月度结算单；生成草稿、锁定、标记已发放、作废、重算、删除草稿；导出提成表。
- 信道：`commissionOverview` `commissionExportDetails` `commissionPeriods` `commissionGeneratePeriod` `commissionConfirmPeriod` `commissionMarkPaid` `commissionVoidPeriod` `commissionResetPeriod` `commissionDeletePeriod`。
- 要点：
  - 计算内核唯一实现 `src/lib/commission.ts`（纯函数），看板 / 经营报告 / 提成页共用同一口径。
  - **计提范围**：仅 `SERVICE` 条目，且有效数量（数量 − 已退数量）> 0；全额退款订单不计提成；商品、套餐、寄养费不计提成。
  - **归属**：条目销售员 → 整单销售员 → 未归属（老板自单，单列「不分配」但计入合计）；提成率分母为「服务实收」，人均产值只算有成交员工。
  - **计价**：`PERCENT` 按实收净额 × 比例（30 即 30%）；`FIXED` 按有效数量逐件计；金额全程分整数运算。
  - **规则快照**：结算时冻结到订单行，缺快照回退服务当前值并标记「估算」；服务 `commission*` 修改不影响历史。
  - **结算单状态机**：`DRAFT → CONFIRMED → PAID`，非草稿可 `→ VOID`（需原因），只有 `DRAFT` 可删除；`DRAFT`「重算」按当前计算覆盖快照；生成幂等（同员工同月复用）；锁定后若订单退款 / 改价出现差额（漂移）只提示不自动改，按当前计算的 drift 缓存限定单轮。
  - 员工办理离职自动生成离职月草稿单（幂等）。

### 6.16 系统设置

- 入口：`/settings/[section]`，8 个子页（`src/components/settings/settings-nav.ts` 唯一注册表，顺序 store → audit → staff → cashier → member-rules → storage → cloud-import → appearance；历史别名 `member-levels` 归一到 `member-rules`）：

| 子页 | 路由 ID | 能力 |
| --- | --- | --- |
| 门店与账号 | `store` | 店名 / 电话；登录账号头像与昵称（压缩 data URL 存 `User.image`）；**成员与权限**（仅云端模式：老板成员列表、邀请 / 撤销邀请 / 移除成员、新建门店）；**数据与隐私**（仅云端模式：导出账号资料 / 导出本店业务数据 / 删除门店数据 / 注销账号，均写 `AuditLog`）；两区块内「审计日志」文案链到审计日志子页 |
| 审计日志 | `audit` | **仅云端模式（`cloudOnly`，本机模式隐藏导航且深链拦截为不可用提示页）**：按当前门店隔离，时间范围 1/7/30/90 天 + 关键词 + 服务端分页；展示操作人、动作、脱敏目标与摘要（摘要由 action + detail 生成，不回显邀请密钥） |
| 员工名册 | `staff` | 员工新增 / 编辑 / 停用 / 办理离职 / 恢复在职，岗位 / 入职日期 / 底薪 / 备注 |
| 寄养计费 | `cashier` | 寄养默认押金与笼位预设日价（预设价仅影响后续新增笼位） |
| 会员与等级 | `member-rules` | 等级与折扣表（数量 / 名称 / 充值门槛 / 保级门槛 / 服务·商品·寄养三类折扣）、有效期与提醒、权益判定、退卡规则；等级表与规则卡分别保存 |
| 数据备份 | `storage` | **仅本机单机版（`localOnly`，联网版 CLOUD 模式隐藏导航且深链拦截为不可用提示页）**：本地库位置 / 大小、打开数据目录、手动备份 / 恢复（VACUUM INTO）、备份目录选择与重置 |
| 云端迁移 | `cloud-import` | **仅桌面端（`desktopOnly`，浏览器端隐藏导航且深链拦截）**。**本机使用（LOCAL）模式**：一键升级到联网版——点击「一键迁移到云端模式」后，主进程用绑定本机使用时签发、存于 safeStorage 的**升级设备凭据**（`UpgradeDeviceKey`，哈希落库）向 `cloud:exchangeUpgradeKey` 换取 15 分钟短会话（仅内存覆盖 Bearer，不写 sessionStorage/不切模式），预检空店后自动开始迁移，**用户无需再次输入账号密码**；仅旧版绑定无凭据或凭据被吊销时回退弹窗登录验证（`CloudIdentityForm variant="upgrade"`，多门店弹窗选店）。全流程进度条（准备 3% → 上传分片 5%~85% → 写入校验 92% → 提交成功 100%），完成弹窗一键「重新登录」（退出并回 `/cloud`）。**云端（CLOUD）模式**：摘要 → 一次确认弹窗 → 进度条 → 完成弹窗。两端均为本机数据一次性复制到当前空云端门店：分片暂存 → 云端单事务落库 + 对账 + 提醒重建 → 本机写导入标记（非破坏，本机保留）；提交成功同时吊销该门店升级设备凭据并删除本机 `upgrade-key.enc`；仅桌面端 + 空门店，一次导入后不可重复 |
| 界面外观 | `appearance` | 明暗模式（浅色 / 深色 / 跟随系统）、预设主题色与自定义 HEX、实时预览；即时生效并自动保存（仅本设备生效） |

- 信道：`settingsGet` `settingsUpdateStore`（事务写 `StoreSettings` + 当前 `User`，可选 `accountProfile`）`settingsUpdateBilling` `settingsUpdateMemberRules`；员工 `settingsStaff*`；存储 `storage*`；云端成员 / 邀请 / 门店 `ownerList` `ownerInvite` `ownerInviteList` `ownerInviteRevoke` `ownerRemove` `storeList` `storeCreate` `storeSwitch`；审计日志 `auditLogList`（`audit:listLogs`，handler `electron/backend/audit-log.ts`，展示口径唯一实现 `src/lib/audit-log.ts`）；合规 `tenantExportData` `tenantDeleteData` `accountExportData` `accountDelete`；单机迁移 `localImportStatus` `localImportBegin` `localImportChunk` `localImportFinish`（桌面专属 IPC，`local:import*`）与 `tenantImportPrecheck` `tenantImportStart` `tenantImportChunk` `tenantImportCommit`（HTTP）。
- 要点：内容区统一填满可用宽度（无 `max-w-*`），表单控件局部限宽、表格自然铺满；同一页面只注册一个 `useUnsavedGuard`；云端专属区块（成员与权限、数据与隐私）在 `LOCAL` 模式不显示；仅本机可用的子页（`settings-nav.ts` 的 `localOnly`，目前为 `storage` 数据备份）在 `CLOUD` 模式、仅云端可用的子页（`cloudOnly`，目前为 `audit` 审计日志）在 `LOCAL` 模式由 `visibleSettingsNavItems({ mode, isDesktop })` 过滤导航、`isSettingsSectionAvailable(section, { mode, isDesktop })` 拦截直访；仅桌面端可用的子页（`desktopOnly`，目前为 `cloud-import` 云端迁移）在浏览器端同样隐藏并拦截（`useIsDesktop` Hook 水合判定）。

### 6.17 会员查档（顶栏全局入口）

- 入口：顶栏「查会员 / 宠物」胶囊（`Ctrl+K` / `⌘K`；`src/providers/member-lookup-provider.tsx`、`src/components/layout/member-lookup-row.tsx`）。
- 能力：按姓名 / 宠物名 / 手机号 / 微信号检索会员（切换门店会清空最近搜索缓存；保留最近 5 条）；对选中会员执行四类动作：载入收银台（可带出会员与等级折扣）、查看档案（深链 `?member=<id>`）、寄养入住、新建预约；换人 / 转散客走同一面板。
- 信道：`memberLookup`（`member:lookup`）`memberLookupByIds`（`member:lookupByIds`）；服务端实现 `electron/backend/member-lookup.ts`，纯逻辑 `src/lib/member-lookup.ts`。
- 备注：`searchGlobal`（`search:global`，订单 / 商品检索契约）仍保留在信道与 `src/app/(app)/search/actions.ts`，当前无独立路由页面；会员检索已统一由查档面板承载。

### 6.18 云端多租户、成员与数据合规

- 入口：`/cloud`（注册 / 登录 / 选店 / 邀请激活）；设置 → 门店与账号内的成员与权限、数据与隐私区块；设置 → 审计日志子页；`/legal/terms`、`/legal/privacy`。
- 能力：多门店创建 / 切换（切店清空购物车 / 会员详情 / 最近搜索缓存）；邀请老板（30 天有效，链接 `/cloud?invite=<key>` 或邀请码）；成员移除、邀请撤销；数据与隐私：导出账号资料、导出本店业务数据（全部租户表 JSON）、删除门店数据（输入完整门店名确认）、注销账号（输入密码；仍是唯一 OWNER 时拒绝）；`AuditLog` 审计与设置「审计日志」子页查看（按当前门店隔离、时间范围 + 关键词 + 分页；操作人 / 目标由服务端解析，手机号脱敏，不回显邀请密钥）。
- 信道：见 §6.1 云端 / 邀请 / 门店信道，以及 `tenantExportData` `tenantDeleteData` `accountExportData` `accountDelete` `auditLogList`。
- 要点：
  - 注册单事务建齐 User / Store / StoreMember(OWNER) / Account / Session / StoreSettings，事务内绑定新门店 RLS 上下文；重复注册不产生孤儿数据。
  - 多店登录先发 10 分钟临时令牌（`storeId=null`），`cloudSelectStore` 仅接受该临时令牌并重新签发绑定 `storeId` 的 30 天正式会话；业务鉴权拒绝 `storeId=null`。
  - 门店至少保留一名 OWNER；禁止移除自己；成员移除 / 账号停用后云端会话立即失效，桌面离线绑定在下次联网复核时清理本地凭据与会话。
  - 邀请激活需同手机号短信验证码（走专用 `invitation:sendCode`）；邀请阶段不发验证码；邀请可查看预览、撤销。
  - 数据导出 / 删除 / 成员 / 门店 / 切换均写 `AuditLog`；云端数据在 PG（50 张表，39 张业务/暂存表启用 RLS），桌面单机数据仍在 `userData/petmanager.db`，两库互不影响；桌面「本机使用」绑定后按 §2.4 迁移并离线使用；跨库数据搬运只支持「设置 → 云端迁移」的一次性整店导入（写 `LOCAL_IMPORT` 审计，非同步）。

### 6.19 商业化与支付渠道现状

- **免费经营工具**：无许可、订阅、试用、付费墙、买断；桌面库中不存在 `LocalAccount / LicenseLease / TrialCounter / SyncCursor` 等商业化表，信道中没有 `license:*` / `sync*`，主进程无心跳与写锁定。云端多租户是联网形态，不是收费门禁。
- **支付渠道**：微信 / 支付宝在线支付网关**未接入**；收银台中的「微信 / 支付宝 / 现金 / 储值 / 押金」是支付方式记账（`PaymentRecord`），线下收款后登记，凭商户号与营业执照的在线支付能力不在本期范围。

### 6.20 应用壳、帮助与主题

- 布局：`src/components/layout/` —— `app-shell`、`sidebar`（收银台 / 看板直达 + 运营中枢 + 商品货盘 + 系统设置，底部固定帮助中心）、`topbar`（查档按钮、新建会员、提醒铃铛、主题切换、浏览器端下载客户端图标 `ClientDownloadIconButton`、账号菜单 / 切店）、`titlebar`（自绘标题栏与窗口控制）、`offline-banner`、`page-transition`；无独立 `/search` 页面。
- 帮助中心 `/help`（`src/components/help/help-content.ts` 静态内容，按「开始使用 / 日常经营 / 商品货盘 / 数据与设置 / 关于」分组）；`/download` 五目标桌面客户端下载页（`src/lib/download-targets.ts` 与 `scripts/build.cjs` 五目标一致；强调「一个客户端，两种使用方式」，不按单机/云端拆分安装包；与顶栏 `ClientDownloadIconButton` 打开的应用内 `DownloadDialog` 共用 `DownloadPanel`）；`/legal/terms` 与 `/legal/privacy` 静态协议页。
- **主题运行时**：`src/providers/theme-provider.tsx` 命令式写 `<html>` 的 `.dark` 与 CSS 变量（不经 React 渲染）；`src/lib/theme/color.ts` 从基准色 `deriveTokens` 生成全套 token；首帧防闪由 `src/lib/theme/inline-script.ts` 完成；多窗口经 `BroadcastChannel` + storage 同步。切换动效两段式：控件动画约 220ms → `startViewTransition` 圆形扩散；圆心必须锚定主题图标容器，`clip-path` 圆心与半径一律用视口百分比（禁止 px，也禁止乘 dpr：百分比按伪元素自身快照盒解析，跨 DPR / 缩放 / 内核版本恒不偏）并带 1.25 倍过扫描（统一走 `themeWipeGeometry`，详见 `docs/plans/明暗主题切换动效方案.md`）。React 锁定 19.2.8，不升 19.3（命令式 DOM 写主题，不依赖 React `<ViewTransition>`）。
- **关闭保护**：主进程拦截 `close` / `before-quit` → 渲染进程 `win:close-requested` → 有未保存改动时应用内 `ConfirmDialog` 确认 → `win:confirm-close` 放行；不使用 `beforeunload`（会弹原生框）。守卫 `src/lib/window-close-guard.ts`，常驻协调器 `src/providers/window-close-provider.tsx`。

***

## 7. 核心业务口径

这些口径是**写死的**，改前先读相关内核与 `docs/plans/全量功能点审计报告.md`，不得在别处重写：

1. **金额与日期**：金额内部整数分运算、Decimal 落库，容差 1 分；业务日期一律本地自然日 `yyyy-MM-dd`（`formatLocalDate`），禁止 `toISOString()` 截断。
2. **折扣**：`manualDiscount` 覆盖会员折扣；`waiveAmount` 独立记抹零；会员等级三类折扣（服务 / 商品 / 寄养费），套餐按原价；券与会员折扣**互斥取更优**，门槛按折前原价。
3. **结算**：唯一入口 `settleOrderTx`；普通购物车传 lines，待结算单额外传 `orderId`；两种模式共用计价 / 券 / 抹零 / 支付 / 库存 / 钱包 / 小票逻辑；`PENDING` 成交保留原销售员（`staffId = input.staffId ?? 原单 staffId ?? null`）。
4. **待结算**：挂单与预约签到统一为 `PENDING Order`；取单可编辑后结算；取消为 `CANCELLED`，无库存 / 资金副作用；载入 / 覆盖策略见 `load-pending-policy.ts`。
5. **库存**：条件 `updateMany` 扣减防超卖；入库 / 回库原子 `increment`；FEFO 按规格过滤；退款回同规格批次；盘点同步批次（Σ 批次 == 库存、盘亏不扣成负、盘盈加最早到期批次）；`StockLog.quantity` 记实际变动。
6. **退款**：行级退款、累计防超额；商品按数量精确回库（回溯同规格批次）；储值 / 押金按累计比例退回余额，外付部分线下退还；仅整单退完恢复支付记录与优惠券（过期→`EXPIRED`）；套餐按「订单 + 行退款张数」精确作废，核销后退款冲销 `PackageRedemption`、返还次数、未过期 `USED_UP → ACTIVE`。
7. **寄养**：`boardingDays()` 按本地自然日最少 1 天；离店登记生成 `BOARDING_FEE` 的 `PENDING` 单并放笼位，可加附加消费合并一张单结算（或收银台携寄养草稿在结算事务内关单）；押金 `DEPOSIT` 抵充整单，多退合并回余额。
8. **会员与储值**：储值即会员；等级由单笔充值本金判定并落库；`BalanceLog.amount` 口径——`RECHARGE` 本金 / `giftAmount` 赠送；`CONSUME` 总扣减（含赠送）/ `giftAmount` 其中赠送；`ORDER_REFUND` 回补额；`REFUND_CARD` 本金 + 赠送；恒等式：期末 = 期初 + 充值本金 + 充值赠送 − 消耗 + 退款回补 − 退卡清户。赠送金占比 > 20%、覆盖月数 = 负债 ÷ 月均固定支出（> 3 月预警）用于看板提示。
9. **员工与提成**：`Staff` 唯一人员来源；三态由 `staffStatus` 判定，离职自动草稿结算单；仅服务条目计提，归属条目销售员 → 整单销售员 → 未归属；`PERCENT` 按实收净额、`FIXED` 按有效数量；规则快照到订单行；结算单 `DRAFT→CONFIRMED→PAID`，非草稿仅可 `→VOID`（填原因），仅草稿可删，生成幂等。
10. **营收 / 利润 / 看板**：唯一实现在 `src/lib/dashboard-core.ts`；取数 `loadPeriodRows`；营业额 = `Σ(order.actualAmount − refundedAmount)`（PAID 且未全退，含储值消耗）；部分退款必须扣 `refundedAmount` 不改 `actualAmount`；`ProfitReport` 复用 `DashboardProfit`；现金收款净额 = 微信 / 支付宝 / 现金 `PaymentRecord` + `BalanceLog(RECHARGE)` + 入住在本期的 `Boarding.deposit` − `RefundRecord.externalRefundAmount` − `CardRefundLog.refundAmount`（排除 BALANCE/DEPOSIT）；收入构成用行级 `item.paidAmount`；采购类支出不进利润表；客流 = 有效订单数（0 元单不算），客单价 = 营业额 ÷ 有效订单数。
11. **套餐**：剩余次数分类型统计；核销率分母 = 总可核销次数（按次数不按张数）；核销记录必须带 `redeemKind`；退款按张数作废、冲销核销并返还次数。
12. **提醒**：`refKey` 幂等；生日按年度；常开无总开关；库存恢复自动清除库存预警（再次缺货重新生成）/ 待结算单结清自动完成对应提醒。
13. **租户与幂等**：`storeId` 只来自服务端会话；应用层 `tenantScopedPrisma` + 云端 RLS 双保险；资金 / 库存写操作按 `(storeId, opId)` 幂等。
14. **无商业化门禁**：许可 / 订阅 / 买断 / 离线宽限是历史规划，**当前版本不存在**，不要在业务代码中假设它存在。

***

## 8. 验证与自检

### 8.1 测试体系

测试统一走 npm（运行器 `scripts/run-tests.cjs` 自动注入 `--conditions=react-server`，不要手敲 tsx + 环境变量）：

```bash
npm test                  # 全部：unit + e2e（不包含 pg 与 UI e2e）
npm run test:unit         # 纯函数单测（dashboard-core / payment-allocation / commission / coupon-display /
                          # schema-version / avatar / theme-wipe / request-context / web-auth-guard / pg-rls-wiring）
npm run test:e2e          # 真实临时库 / 真实 handler 的 e2e（看板↔财务/提成同源、提成快照、员工离职、
                          # 会员查档、套餐退款、状态守卫、指标同数、库存一致、预约批次、分页排序、
                          # 核销漂移、租户隔离、云端认证、桌面接线、p3/p4/p5 等）
npm run test:cloud-pg     # 真实 PostgreSQL 回归（docker PG + 生产模式 cloud-server + mock PNVS，自建/清理临时库）
npm run test:desktop-cloud # 真实 Electron + CDP 验证桌面端云端模式 / 本机使用绑定（需 PG + 已构建产物）
```

- 单测与 e2e 只跑纯逻辑 / 临时 SQLite 库，不依赖 Electron；`test:cloud-pg` 与 `test:desktop-cloud` 需要本地 docker PG 与构建产物。
- **UI 实测**（真实 Electron + CDP，公共库 `scripts/ui-e2e-lib.cjs`，前置 `npm run build && npm run esbuild:electron && npm run electron:prepare`）：`theme-ui.e2e.cjs`（主题切换 / 圆心与半径断言把百分比 × 视口 CSS 尺寸折回像素后与图标中心比对，不得再除以 dpr）、`dashboard-ui.e2e.cjs`、`finance-ui.e2e.cjs`、`commission-ui.e2e.cjs`、`settings-account-ui.e2e.cjs`、`staff-settings-ui.e2e.cjs`、`button-ui.e2e.cjs`、`member-lookup-ui.e2e.cjs`、`boarding-ui.e2e.cjs`、`desktop-cloud-ui.e2e.cjs` 等。切深色可改 localStorage `petera.theme.mode` 后 reload；React 断言前等两帧 rAF。
- 数据一致性：`npm run seed:demo:verify`（订单金额勾稽、余额 = 流水合计、库存 = 末次流水、批次合计 = 库存、各状态覆盖等）。

### 8.2 静态检查与构建自检

```bash
npm run lint                  # ESLint + 裸按钮守卫 + 租户上下文守卫
npx tsc --noEmit
npm run build                 # 类型检查 + 静态导出（out/）
npm run cloud:build           # 云端 API 产物（dist/cloud/server.mjs，不含 SQLite）
npm run esbuild:electron && npm run electron:prepare
npm run build:win -- --dir    # 桌面端全量装配（dist/app → release/build/win-x64/win-unpacked）
PM_SMOKE=1 <launch unpacked exe>   # 生产路径启动冒烟（迁移 / 引导 / 窗口加载后自动退出）
```

> 视觉改动必须实测（无头 Chrome / 真实 Electron + CDP 量几何与对比度），Tailwind v4 只扫源码类，新增 `text-*-foreground` 须同步映射 `--color-*-foreground`。

### 8.3 改动涉及以下链路时必须逐项回归

正常结算（混合支付 / 储值 / 押金 / 找零 / 券与折扣互斥）、退款回滚（商品 / 储值 / 押金 / 券 / 套餐 / 核销冲销 / 多张套餐）、条件 update 防超卖与原子入库、预约签到 → 待结算（`settlePendingOrder`）、寄养离店登记与收银台合并结算、提成计算与结算单状态机、看板↔支出↔提成同源同数、租户隔离（应用层 + RLS）、状态字段 zod enum 守卫、主题切换几何与关闭保护（如涉及）。

***

## 9. 上线前检查清单

> 按优先级排序。☐ = 未完成，执行后打勾；云端生产部署细节见 `docs/部署/生产部署与上线检查.md`。

### 9.1 代码与版本管理

- ☐ 发布前工作区干净、提交与变更记录完整（分支 / 标签策略）；确认 `.gitignore` 覆盖 `.next/`、`dist/`、`release/`、`out/`、`*.tsbuildinfo`、`src/generated/`、`.env*`、日志。
- ☐ 双 schema 生成物不提交、由 `prisma:generate:all` 重新生成；迁移文件与 schema 同步。

### 9.2 安全与账号

- ☐ 注册制无默认账号；桌面密码 ≥6 位、云端密码 ≥8 位含字母数字由 zod 校验，bcrypt 哈希。
- ☐ 会话策略确认：桌面本地 7 天、云端 30 天（多店临时令牌 10 分钟）、离线凭据 365 天。
- ☐ 生产短信仅 `aliyun-pnvs`，`local-mock` / `ALLOW_SMS_MOCK=true` 启动 fail-fast 已验证；PNVS 凭据与签名名称已核对。
- ☐ 忘记密码走 `cloud:requestPasswordReset` + `cloud:resetPassword`，断网禁用提示正确；本地重置码流程无残留。
- ☐ 桌面 `safeStorage` 可用（Windows DPAPI / macOS Keychain），离线凭据不清明文落盘；会话 token 清理路径（退出 / 失效 / 切本机使用）已验证。
- ☐ 云端：HTTPS + HSTS + Nginx 限流、`CLOUD_TRUST_PROXY=true`（反代后取真实 IP）、CORS 白名单、`petera_app` 非表所有者且 NOBYPASSRLS、RLS 事务绑定验证通过。

### 9.3 数据与合规

- ☐ 正式迁移验证：含旧数据的 SQLite 库升级一次，老数据不丢、页面不报错；云端生产同版本 `migrate deploy` / `status` / `diff` 演练零差异。
- ☑ 生产库不落演示数据（桌面 `demo: false`，云端无演示 seed）；`seed:demo` 仅开发 / 演示使用。
- ☐ 数据与合规：`/legal/terms`、`/legal/privacy` 文本与 `docs/合规/个人信息合规与数据通道清单.md` 确认；注册 / 邀请告知同意、导出与删除通道可用、`AuditLog` 留痕、DPA 与留存策略书面确认。
- ☐ 备份与恢复：桌面 VACUUM INTO 备份 / 恢复实测；云端 RDS 自动备份 + PITR 演练，日终对账告警通道可达。

### 9.4 发布构建

- ☐ `npm run build:win`（以及需要的 mac 目标）产出安装包，检查产物、安装 / 卸载 / 升级路径；`build:icon.ico` / `icns`、productName 与版本号确认。
- ☐ Windows 代码签名证书 / macOS Developer ID 签名与公证（未就绪时按部署文档以未签名包内测替代并显著标注）。
- ☐ 打包后冒烟：`PM_SMOKE=1` 生产路径启动、空库引导、首启注册（联网）/ 登录 / 关键业务可操作。
- ☐ 全量回归：`npm test`、`npm run lint`、`npx tsc --noEmit`、`npm run build`、`npm run cloud:build`、`npm run esbuild:electron`、`npm run electron:prepare` 全过；按 §8.3 清单回归。
- ☐ 云端回归：`npm run test:cloud-pg`、`npm run test:desktop-cloud`（需 PG 与构建产物）。

### 9.5 上线前功能决策（确认即可，不一定要改代码）

- ☐ 小票打印 / 电子小票：电子小票已实现，**实体小票打印明确不做**。
- ☐ 扫码开单：P2 可选（商品 / SKU `barcode` 已预留）。
- ☐ 微信 / 短信推送提醒：未做（短信仅用于云端账号验证 / 邀请 / 找回密码）。
- ☐ 桌面单机只有老板一个登录账号；员工名册为非登录档案；云端仅有 OWNER 成员关系，无店员子账号。
- ☐ 支付渠道：仅线下收款后的方式记账，在线支付网关未接入。

***

## 10. 已知缺口与明确不做

| 项 | 状态 |
| --- | --- |
| 电子小票 / 小票打印 | 电子小票已实现；实体小票打印不做（产品决策） |
| 扫码开单（扫码枪） | P2 可选（商品 / 规格 `barcode` 已预留） |
| 微信 / 短信推送提醒 | 未做（短信仅用于账号验证类；提醒引擎结构已预留推送扩展） |
| 驱虫到期提醒 | 未做（驱虫记录已实现，提醒源仅生日 / 疫苗 / 寄养到期 / 寄养待结算 / 库存） |
| 工资核算（底薪 + 提成 / 奖金扣款） | 未做（底薪仅录入展示；提成按服务提成配置统计并可月度结算） |
| 在线支付网关（微信 / 支付宝） | 未接入（资质 + 商户号；目前仅记账线下支付方式） |
| 桌面端许可 / 订阅 / 付费墙 | **未接入**（免费使用，无商业化表与写门禁） |
| 桌面单机与云端数据自动同步 | 未做（两库独立；桌面「本机使用」是一次性本机绑定并迁移旧 `local-store` 数据，不持续同步）。已提供**一次性整店快照导入**：设置 → 云端迁移（桌面端、仅空云端门店、35 张业务表 + StoreSettings、分片暂存 + 单事务 + 对账 + 提醒重建；本机数据保留为副本并写 `config.json` `localImport` 标记，不可重复导入） |
| 云端多租户 / 多老板 / 多门店 | **已实现**（PG + RLS + 幂等 + 审计 + 数据合规通道） |
| 连锁分店高级运营 / 小程序商城 / 采购管理 | P2 及以后 |
| 云端文件 / 凭证附件存储 | 未做（头像以压缩 data URL 随账号保存） |

***

*本手册会随项目演进更新；改代码请同步维护本文档、`README.md` 与相关方案文档。*
