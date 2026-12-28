# 宠纪 PetEra · 开发者手册

> 面向开发者（店主本人）的项目使用手册，不是给操作员的用户手册。
> 本文档回答三个问题：**这个项目长什么样**、**每个功能怎么用/怎么实现**、**上线前还要做什么**。
> 适用版本：2026-10-27（P0 / P1 迭代全部完成；产品为**纯离线单机版**，许可/订阅/云同步/付费墙与云端服务端均已移除）。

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

**宠纪 PetEra** 是面向小型宠物店的单店经营管理系统，覆盖：收银、会员、宠物档案、服务、商品库存、套餐、寄养、预约、财务、营销、员工名册、智能提醒。

| 项    | 值                                                                      |
| ---- | ---------------------------------------------------------------------- |
| 产品形态 | **Electron 桌面应用**（Windows），纯本地离线，数据全部存于本机 SQLite                    |
| 商业模式 | 当前为**免费本地版**；试用 / 订阅 / 买断、付费墙为未实施的商业化设计（见 §6.18）          |
| 渲染层  | Next.js 16（**静态导出**，生产走 `app://` 协议，无 HTTP 服务）                         |
| 主进程  | Electron 44，`electron/backend/*` 执行业务                                  |
| 数据库  | libSQL / SQLite 本地文件 + Prisma 7（`@prisma/adapter-libsql`）              |
| 认证   | better-auth（本地账号，密码 bcrypt，`Account.password` providerId="credential"） |
| 云端   | 无（纯离线单机，无外部服务依赖）                                                |
| UI   | React 19 + Tailwind v4 + shadcn 风格 + Base UI + motion + sonner 通知      |

当前目录状态（2026-10-21）：

- **`docs/plans/P0-DEV-PLAN.md`**：P0 四任务（折扣抹零 / 挂单取单 / 交班日结 / 提醒引擎）——✅ 全部完成

- **`docs/plans/P1_ITERATION_PLAN.md`**：P1 六迭代（疫苗驱虫 / 盘点批次效期 / 财务成本利润 / 优惠券 / 细粒度权限审计 / 周报导出）——历史已完成；其中权限与审计已在「单店精简」迭代整体移除

- **`docs/plans/COMMERCIALIZATION_IMPLEMENTATION_PLAN.md`**：商业化四阶段历史规划。阶段 A 的云端服务端（原 `cloud/`）已于 2026-10-27 纯离线单机化改造中移除；阶段 B–D 从未实施，且 2026-10-21 的 `local_only` 迁移已从本地库移除许可/同步相关表。

***

## 2. 运行时架构

### 2.1 总体分层

```
UI 组件（src/components） / 页面（src/app）
   │ 调用 actions.ts wrapper（每个模块一个，re-export 契约类型）
   ▼
src/lib/ipc/client.ts  invoke(Channel.xxx, { args, token })
   │  Electron preload（contextBridge）→ ipcRenderer.invoke("app:"+channel)
   ▼
electron/src/ipc.ts  dispatcher：解包 → 鉴权（登录态）→ handler
   ▼
electron/backend/<module>.ts  handler（zod 校验 → 业务 → toSerializable）
   │  核心业务逻辑在 src/lib/*.ts（如 ledger.ts / shift.ts / reminders.ts）
   ▼
Prisma / libSQL 本地库（生产：userData/petmanager.db）
```

### 2.2 生产与开发两套运行方式

| 模式                        | 渲染层加载                              | 数据库                             |
| ------------------------- | ---------------------------------- | ------------------------------- |
| 开发 `npm run electron:dev` | `next dev` @ localhost:3000        | `prisma/dev.db`（可用 `npx prisma db seed` 灌入演示数据） |
| 生产（打包后）                   | 静态导出产物 `renderer/` 经 `app://` 协议加载 | `userData/petmanager.db`（无演示数据） |

关键点：

- `next.config.ts`：`output: "export"` + `trailingSlash` + `images.unoptimized`。

- 生产**无 HTTP 服务器**，资源全部来自本地静态文件；不要依赖服务端能力（无 server runtime）。

- `app://` 协议（见 `electron/src/main.ts` 的 `registerAppProtocol`）解决 `file://` 下 Next 客户端路由绝对路径解析错误的问题。

- preload 源码 `electron/src/preload.ts`（esbuild 产出 `dist/electron/preload.cjs`）：`contextBridge.exposeInMainWorld("desktop", { isDesktop, platform, api: { invoke } })`，走 `ipcRenderer.invoke("app:" + channel)`，信封 `{ args, token }`。

- 会话 token 存 `localStorage["pm.token"]`（`src/lib/ipc/client.ts`）。**浏览器环境直接跑 web 会报"当前为浏览器环境，本系统仅支持桌面版客户端运行"**。

- 主进程单实例锁；用户数据目录 `config.json` 仅持久化 `betterAuthSecret`。

### 2.3 启动链（`electron/backend/startup.ts`）

1. 数据库迁移（`src/lib/db/migrate.ts`，等价 migrate deploy）
2. 引导数据（`src/lib/db/seed.ts`：系统设置单例 + 演示数据；**注册制下不预置账号**，首次安装须在登录页注册）
3. 智能提醒扫描（`src/lib/reminders.ts`，幂等）
4. 过期券 / 过期套餐状态同步（`syncExpiredCoupons` / `syncExpiredPackages`，幂等）

> 启动链无条件执行本地迁移、引导数据与状态同步；无许可心跳、无云同步任务。

***

## 3. 代码约定（新增功能必须遵守）

### 3.1 三层四件套（新增一个业务能力必须齐全）

```
1. src/lib/ipc/channels.ts        加 Channel.xxx 常量
2. src/lib/contract/<module>.ts   契约类型 + zod schema（渲染层与主进程共享）
3. electron/backend/<module>.ts   handler（zod safeParse + try/catch + toSerializable）
4. electron/backend/register.ts   registerChannel(Channel.xxx, handler, { role?/permission? })
   + src/app/(app)/<module>/actions.ts  wrapper（页面 import 它）
```

缺一不可；页面组件不许直接调 `invoke`。

### 3.2 硬性规范

- **金额一律整数分运算**：`toCents / toYuan`（`src/lib/ledger.ts`），落库 Decimal，UI 用元。

- **handler 返回前必须** **`toSerializable()`**（`electron/backend/serialize.ts`：DateTime→ISO、Decimal→number），不得直接返回 Prisma 原始对象。

- **所有入参 zod (v4) 校验**；错误结构 `{ ok: false, error: string }` 或 `{ error: string }`。

- **多步写用** **`prisma.$transaction`**；防超卖/防双花用**条件 updateMany**（参考 `deductStockFEFO`）。

- 业务单号用 `generateNo(prefix)`（`ledger.ts`）。

- 结算核心唯一入口 `settleOrderTx` 在 `src/lib/ledger.ts`：普通购物车传 lines，待结算单额外传 `orderId`；**触碰结算链路必须回归**。

- 新信道默认 = 登录用户可用；不再有角色 / 权限点选项。

- **SQLite 限制**：不支持 `String[]` 标量列表（用关联表或 Json）；给已有表加**必填列必须带默认值**或先加可空列。

- **不要手改** **`src/generated/prisma`**；不要动 `src/lib/db/migrate.ts` 迁移机制。

- 注释用中文，说明业务规则与口径。

### 3.3 账号与员工模型

- 登录账号只有老板：`User` 只承担认证职责，不含 `role` / 权限点；登录后拥有全部业务功能。

- 员工是 `Staff` 员工名册（不参与登录）：`Order.staffId` / `Appointment.staffId` / `Boarding.staffId` 关联 `Staff`；`BalanceLog.staffId`、`CardRefundLog.staffId`、`Stocktake.staffId` 为 `Staff.id` 字符串（老板本人操作时为空）。

- 老板不创建 `Staff` 记录；老板开单不关联员工，订单 `staffId` 为空。

- 员工只停用、不删除，保证历史订单仍能显示人员姓名。

> 当前版本无许可/付费墙写门禁，也没有角色/权限校验；所有功能由唯一登录账号使用。

***

## 4. 开发环境与运行

### 4.1 常用命令

```bash
npm install                     # 安装依赖

# 桌面端开发（唯一可运行业务的形态）：next dev + esbuild 打包主进程 + Electron 启动
npm run electron:dev

# 仅调 UI 静态效果：npx next dev（IPC 不可用，会报"仅支持桌面版"）

# 数据库
npx prisma validate             # 语法检查
npx prisma migrate dev --name x # 改 schema 后生成并应用迁移（本地 dev.db）
npx prisma migrate deploy       # 生产库应用迁移（startup 启动链也会自动跑）

# 构建 & 打包
npm run build                   # Next 构建（含类型检查）
npm run build:win               # Windows x64 → NSIS 安装包
npm run build:win-arm64         # Windows ARM64 → NSIS 安装包
npm run build:mac-arm           # Apple Silicon Mac → dmg + zip（需在 macOS 上执行）
npm run build:mac-intel         # Intel Mac → dmg + zip（需在 macOS 上执行）
npm run build:mac-universal     # macOS 通用包 → dmg + zip（需在 macOS 上执行）
# 通用选项：--dir（只出未打包目录）、--skip-next（复用已有 out/）
```

### 4.2 登录账号（注册制）

系统**不再预置默认账号**，安装后必须先注册：

| 账号类型 | 规则 |
| ------- | ---- |
| 手机号 | 中国大陆 11 位（`^1\d{10}$`） |
| 邮箱 | 常规邮箱格式 |

- 登录账号 = 手机号或邮箱 + 密码；**仅格式校验，不发验证码**；账号本机唯一不可重复。
- **首次注册自动成为唯一登录账号**：纯本地判定（本机无任何账号时首个注册者），不依赖网络与云端。
- 门店初始化后主进程 `register` 拒绝二次注册并返回“本店已初始化，请使用老板账号登录”；系统不再创建员工登录账号。
- 员工改为「设置 → 员工名册」中的非登录档案（姓名、岗位、电话、入职日期、底薪、备注），仅用于业务指派与提成统计。
- 密码本地 bcrypt 哈希，纯离线可登录。
- 「设置 → 员工账号」不支持创建第二个老板账号。

### 4.3 纯离线运行

- 桌面端不连接任何外部服务：无账号注册中心、无许可心跳、无云同步端点。
- 全部数据仅存于本机 SQLite（生产 `userData/petmanager.db`），断网可完整使用。
- 数据迁移方向：设置页「数据存储」提供手动备份 / 恢复（VACUUM INTO 一致性快照）。

***

## 5. 数据模型速览

Prisma 模型（`prisma/schema.prisma`，SQLite）：

| 领域   | 模型                                                                              |
| ---- | ------------------------------------------------------------------------------- |
| 账号   | `User` / `Session` / `Account` / `Verification`                                  |
| 员工名册 | `Staff`                                                                          |
| 会员宠物 | `Member` / `Pet` / `PetVaccine` / `DewormRecord`                                  |
| 服务商品 | `ServiceCategory` / `Service` / `ProductCategory` / `Product` / `Brand` / `Supplier` |
| 订单支付 | `Order` / `OrderItem` / `PaymentRecord` / `Expense`                               |
| 套餐   | `PackageType` / `PackageItem` / `Package` / `PackageRedemption`                  |
| 寄养预约 | `Cage` / `Boarding` / `Appointment`                                              |
| 进销存  | `StockLog` / `Stocktake` / `StocktakeItem`                                       |
| 营销   | `CouponTemplate` / `Coupon`                                                      |
| 运营   | `Reminder` / `StoreSettings`                                                     |

> 商业化表（`LocalAccount` / `LicenseLease` / `TrialCounter` / `SyncCursor`）已于 2026-10-21 `local_only` 迁移中从本地库移除，schema 中不再存在。

关键口径与既有约束已在 schema 注释中写明（如 `Order.waiveAmount`、`Order.staffId` 关联员工名册、`Reminder.refKey` 幂等键等）。改库结构一律走 prisma migration。

***

## 6. 功能手册（按模块）

> 每个模块给出：**入口**（路由 + 主要组件）、**能力清单**、**信道**（actions.ts 调用的 `Channel.*`）、**权限**、**要点**。
> 所有「信道」都通过 `src/app/(app)/<module>/actions.ts` 暴露给页面；动作名见 `src/lib/ipc/channels.ts`。

### 6.1 认证与账号

- 入口：`/login`（`src/app/(auth)/login/`，`src/components/auth/login-form.tsx`）；顶栏右侧退出。

- 信道：`authSignIn` / `authSignOut` / `authGetSession` / `authRegister` / `authCheckInitialized`（均 `{ auth: false }`，无需登录）。

- 要点：

  - better-auth **本地账号密码登录**（主进程 `auth-service.signIn` 调 `api.signInUsername`）→ 签发会话 → token 存 `localStorage["pm.token"]` → 每次 IPC 携带；`verifyToken` 直接查 session 表（token 精确匹配 + 未过期 + 用户 active）。登录账号为**手机号或邮箱**，本地校验（缓存 bcrypt 哈希），**断网可登录已绑定账号**。

  - **登录页「登录」「注册」两个 Tab 始终并排显示**（避免单 Tab 被拉宽）：首次安装（`authCheckInitialized` 判空库）默认落在注册 Tab 并创建老板（BOSS）；门店已初始化后默认落在登录 Tab，注册 Tab 仍可见但后端 `register` 拒绝二次注册（提示"本店已初始化…"，店员 STAFF 统一由老板在「设置 → 员工账号」创建）。better-auth `usernameValidator` 放行手机号/邮箱（`src/lib/account.ts isValidAccount`）。

  - **注册纯本地完成**：`auth-service.register` 直接写本地 SQLite（User + credential Account），仅在门店未初始化时可用且固定 BOSS 角色；不访问任何云端，无 `bindCloudAccount` / `scheduleCloudBinding` 逻辑。`User.email` 用唯一占位 `@petera.local`（`placeholderEmail`）。

  - 注册成功后直接签发会话返回 token，无需二次登录。

### 6.2 收银台 POS（核心）

- 入口：`/pos`（`src/components/pos/pos-page.tsx` + `catalog.tsx` + `cart-panel.tsx` + `settlement.tsx`）。

- 能力：商品/服务目录、会员搜索与切换、购物车（Zustand `src/stores/pos-cart.ts`）、**混合支付**（微信/支付宝/现金/储值/押金）、会员等级折扣、**行级手动折扣 + 整单抹零**、**挂单/待结算单统一取单结算**、优惠券抵扣、套餐核销。

- 信道：`posCatalog` `posStaffList` `posSearchMembers` `posMemberPackages` `posSettleOrder` `posListPending` `posGetPending` `posPendingCreate` `posPendingCancel`。

- 权限：登录即可；手动折扣与抹零始终可用。

- 要点：

  - 购物车是**纯内存**，刷新即丢；挂单 / 预约签到统一落库为 `PENDING Order`。

  - 结算核心唯一入口 `settleOrderTx`（`src/lib/ledger.ts`）：普通购物车传 lines；待结算单额外传 `orderId`，更新原单并保留单号。

  - 事务内完成：折扣 → 优惠券 → 抹零 → 储值扣减 → 支付记录 → 库存扣减（FEFO）→ 套餐核销 → 电子小票快照。

### 6.3 会员中心

- 入口：`/members`（`src/components/members/`：`member-list`、`member-detail-sheet`、`member-tabs`（档案/宠物/资产/流水）、`new-member-dialog`、`member-edit-form`、`member-assets`、`logs-panel`）。

- 能力：会员增改（手机号唯一）、新建宠物、**储值**（余额）、**疫苗/驱虫记录录入/编辑/删除**、余额流水、资产（余额/累计优惠/优惠券）。

- 信道：`memberList` `memberDetail` `memberCreate` `memberUpdate` `memberCreatePet` `memberAddBalance` `memberAddVaccine/Update/Delete` `memberAddDeworm/Update/Delete`。

- 要点：会员等级按「单笔充值本金」落库在 `Member.memberLevel`；等级配置由 `StoreSettings.memberLevelConfig` 驱动（`src/lib/member-level.ts`）。会员详情资产 Tab 展示可用 / 已用 / 已过期或作废的优惠券。

### 6.4 订单中心

- 入口：`/orders`（`src/components/orders/orders-page.tsx`）。

- 能力：订单列表（筛选/分页）、订单详情（明细/支付/退款）、**退款**、**待结算单取消**（订单中心与收银台共用）。

- 信道：`orderList` `orderDetail` `orderRefund` `orderCancelPending`。

- 要点：

  - 退款用 `Order.refundedAmount` 累计校验防超额；部分退款支持。

  - 退款回滚：库存（RETURN\_IN 回库）、套餐（作废）、余额按比例回补；优惠券整张恢复（已过期则恢复为 `EXPIRED`）。

  - `PENDING` 订单取消后为 `CANCELLED`，不产生库存 / 资金副作用。

### 6.5 服务管理

- 入口：`/services`（`src/components/services/services-page.tsx`）。

- 能力：服务分类、服务项目（标准价/时长/**佣金**：PERCENT 或 FIXED）、启停。

- 信道：`serviceList` `serviceCategories` `serviceCreateCategory` `serviceCreateService` `serviceUpdateService` `serviceUpdateStatus`。

### 6.6 库存管理

- 入口：`/inventory`（`src/components/inventory/`：`inventory-page`、`new-product-dialog`、`stock-op-dialog`、`batch-panel`、`stocktake-panel`）。

- 能力：商品 CRUD（成本/零售价/阈值/条码/效期）、分类、**入库（可带批次）/出库/报损**、**批次管理与 FEFO 出库**（P1-B）、**库存盘点**（账面快照→实盘→diff 确认，P1-B）、临期（≤90 天）与过期预警标签、库存流水。

- 信道：`inventory*` 系列（商品 / 分类 / 品牌 / 供应商 / 出入库 / 批次 / 盘点）。商品品牌只使用 `brandId` 关联 `Brand`。

- 要点：

  - 出库按 FEFO（`expiryDate ASC`），批次余量不足时报"库存不足"。

  - 盘点是「diff 调整」（`actualQty - bookQty`），不做全量覆盖。

  - 商品 `expiryDate` 取最新批次效期（可空）。

### 6.7 套餐管理

- 入口：`/packages`（`src/components/packages/`：`packages-page`、`new-package-dialog`）。

- 能力：次卡（COUNT）/组合（COMBO）套餐类型、已售套餐（会员名下）、核销记录；收银台可核销会员套餐。

- 信道：`packageList` `packageCreate` `packageToggleStatus` `packageSold` `packageRedemptions` `packageFormData`。

- 要点：套餐购买在收银台为 `PACKAGE` 条目；核销为 `PACKAGE_REDEMPTION` 行 + `PackageRedemption` 记录。

### 6.8 员工名册

- 入口：`/settings/staff`（`src/components/settings/sections/staff-section.tsx`）。

- 能力：员工新增 / 编辑 / 停用 / **办理离职 / 恢复在职**，维护姓名、岗位、电话、入职日期、月底薪与备注；不创建登录账号、不分配权限。

- 信道：`settingsStaffList` `settingsStaffCreate` `settingsStaffUpdate` `settingsStaffToggle` `settingsStaffResign` `settingsStaffReinstate` `settingsStaffResignPreview`。

- 要点：`Staff` 仅作为业务人员档案；老板本人不出现在名册中。底薪与入职日期仅录入展示，本期不做工资核算。

- **在职三态**：在职 / 已停用（可逆临时禁用）/ 已离职（终态，带离职日期与原因），判定唯一实现在 `src/lib/staff.ts` 的 `staffStatus`。`Staff` 表新增 `leaveDate` / `leaveReason` / `leaveNote` 三列。

- **办理离职**：记录离职日期与原因 + 自动置 `active=false`（开单 / 预约 / 寄养按 `active=true` 过滤，故离职后不可再被指派）+ 自动生成**离职月提成草稿结算单**（复用 `generateCommissionPeriod`，同月已有单幂等复用）。校验：离职日期不得晚于今天、不得早于入职日期、不得重复办理。

- **撤销离职**：清空离职三字段并恢复 `active=true`；离职**前预检**（`settingsStaffResignPreview`）只提示不阻断，统计未发放提成结算单、在住寄养（`CHECKED_IN`）、未完成预约。

- 历史数据不受影响：订单与提成明细照算，提成页显示「已离职 + 离职日期」。日期字段一律输出本地自然日 `yyyy-MM-dd`（`formatLocalDate`），不用 `toISOString()`（本地零点转 UTC 会退一天）。

- **旧数据回填**：在 `leaveDate` 列出现之前，离职只能靠「`active=false` + 备注写明离职」表达（演示数据写「2026年8月离职」），应用分不清「临时停用」与「已离职」，于是旧记录仍显示「已停用」且能重复办理离职。迁移 `20261228140000_staff_resign_backfill` 把**备注里明确写了「离职」且已停用**的旧记录补成正式离职记录：离职日期取备注中的年/月/日（缺日按当月最后一天），解析不到日期时用迁移当天；离职原因填「其他」（旧数据没有原因字段，备注原文保留）。普通「临时停用」记录不受影响。时间写法用 SQLite `datetime(..., 'utc')` 换算本地零点，各时区读回的本地日期一致。

### 6.9 预约管理

- 入口：`/appointments`（`src/components/appointments/`）。

- 能力：预约列表、新建（服务/寄养）、签到、取消/状态更新。

- 信道：`appointmentList` `appointmentCreate` `appointmentUpdate` `appointmentCancel` `appointmentCheckIn` `appointmentFormData` `appointmentSearchMembers`。

- 要点：服务预约签到 → 生成 PENDING 待结算订单 → 收银台「待结算」列表取单，结算时传 `orderId`；寄养预约签到 → 进入寄养流程。预约可指派员工名册中的员工。

### 6.10 寄养管理

- 入口：`/boarding`（`src/components/boarding/`：`boarding-page`、`cage-board`、`check-in-dialog`、`check-out-dialog`、`weekly-calendar`、`records-tab`）。

- 能力：笼位管理（大小/状态：空闲/占用/维修）、入住（押金/日租/预期离店）、周历视图、**离店结账**（押金DEPOSIT抵充、多退到余额、总费用计算/加急费/折扣）。

- 信道：`boarding*` 系列（summary/cages/createCage/updateCageStatus/checkInFormData/searchMembers/checkIn/list/checkOutData/previewFee/checkOut/calendar）。

- 要点：离店结算复用 `settleOrderTx`（同一事务内完成，资金/笼位/记录一致）；入住可指派员工名册中的员工，结算订单以此归属提成。

### 6.11 经营看板

- 入口：`/dashboard`（`src/components/dashboard/`：`dashboard-page`、`charts`、`weekly-report-card`）。

- 能力：今日概览（营收/单量/客单）、7/30 天趋势、收入构成、Top 排行、库存预警、套餐核销率、提成汇总（按员工名册）、**经营周报**（近7天，折叠卡片）、**CSV 导出**（订单流水/商品汇总/库存列表）。

- 信道：`dashboardOverview` `dashboardWeeklyReport` `dashboardExportGoods`。

- 要点：聚合逻辑在 `src/lib/dashboard.ts`；CSV 生成 `src/lib/export-csv.ts`（BOM 防 Excel 乱码，前端 Blob 下载）。

### 6.12 财务管理

- 入口：`/finance`（`src/components/finance/finance-page.tsx`）。

- 能力：**费用录入/删除**（房租/水电/工资/采购/其他）、**利润报表**（实收/商品成本/费用/利润/客单价/毛利率，7/30/90 天）、按日利润柱状图。

- 信道：`financeAddExpense` `financeListExpenses` `financeDeleteExpense` `financeProfitReport` `financeProfitDaily`。

- 要点：利润 = 实收 − 商品成本 − 费用；`OrderItem.costPrice` 为结算时成本快照，历史订单为 null 按现进价估算并标注"含估算"。

### 6.13 营销中心

- 入口：`/marketing`（`src/components/marketing/marketing-page.tsx`）。

- 能力：**优惠券模板**（满减 FIXED\_AMOUNT / 折扣 DISCOUNT，门槛/发行量/限领/有效期/启停）、**发券**（必须归属到具体会员，生成券码、一键复制全部）、券列表（按券码 / 会员姓名 / 手机号搜索、模板筛选、状态含已作废、使用订单与时间、复制与作废）、**收银台可用券一键使用**。

> 发券**不支持匿名**：券始终绑定一个会员（`Coupon.memberId` 必填），核销、限领、退款恢复都以会员为单位。早期文档曾写「选中会员或匿名」，但匿名券没有归属主体 —— 谁领、怎么核销、限领怎么算都没有定义，该路径已取消。

- 信道：`marketingListTemplates` `marketingCreateTemplate` `marketingToggleTemplate` `marketingIssueCoupon` `marketingListCoupons` `marketingCancelCoupon` `marketingMemberCoupons` `marketingClaimCoupon` `marketingPreviewCoupon`。

- 要点：券与等级折扣**互斥取更优**（防负价）；退款时未过期券整张恢复、已过期券恢复为 `EXPIRED`；券使用条件 updateMany 防并发双花；模板停用只停止新发 / 新领，存量券在有效期内仍可核销；启动与列表查询时同步过期券。

### 6.14 提醒中心

- 入口：`/reminders`（`src/components/reminders/reminders-page.tsx`）；顶栏铃铛角标（每 60s 轮询 PENDING 数），点击进入。

- 能力：四类提醒——**会员生日**（未来7天，按年）、**疫苗到期**（前7天）、**寄养到期**（前1天/当天）、**库存预警**（stock ≤ threshold，库存回升自动 DONE）；列表筛状态、标记完成/忽略、点击跳转对应对象、手动扫描。

- 信道：`reminderList` `reminderMarkDone` `reminderDismiss` `reminderScan`。

- 要点：引擎 `src/lib/reminders.ts`，`refKey` 幂等键（`type:refId[:年度]`）；启动链第4步自动扫描；提醒常开、无总开关（历史字段 `StoreSettings.reminderEnabled` 保留列但不再读取）。

### 6.15 忘记密码（登录页本地重置）

- 入口：登录页「忘记密码？」（`src/components/auth/forgot-password-dialog.tsx`）。

- 能力：输入登录账号后，主进程生成 6 位一次性重置码并写入本地数据目录的 `petera-password-reset.txt`；读取文件中的重置码并设置新密码（≥6 位、两次一致）。重置成功后删除重置码文件并注销该账号全部会话。

- 信道：`authRequestPasswordReset` `authResetPassword` `authOpenResetFolder`（均免登录）。

- 要点：单机离线场景以「能读取本机数据目录」作为身份边界；重置码 10 分钟有效、最多试错 5 次，仅存于主进程内存，应用重启后失效。设置页不再提供修改密码入口。

### 6.16 系统设置

入口：`/settings/[section]`，6 个子页（`settings-nav.ts` 为唯一注册表，按「主体 → 业务规则 → 系统维护」排列；历史别名 `member-levels` 归一到 `member-rules`）：

| 子页 | 能力 |
| ----- | ------------------------------------------------------------------------- |
| 门店与账号 | 店名 / 电话 + 登录账号头像与昵称（压缩 data URL 存 `User.image`，仅本机，随 DB 备份） |
| 员工名册 | 员工新增 / 编辑 / 停用 / 办理离职（离职日期 / 原因 / 交接说明），岗位 / 入职日期 / 底薪 |
| 寄养计费 | 寄养默认押金与笼位预设日价（路由 ID 保留 `cashier`） |
| 会员与等级 | 会员有效期、到期提醒、权益判定、退卡规则 + 等级数量 / 名称 / 充值门槛 / 保级门槛 / 三类折扣（路由 ID 保留 `member-rules`） |
| 数据备份 | 本地库路径/大小展示、打开数据目录、**手动备份 / 恢复**（VACUUM INTO 一致性快照） |
| 界面外观 | 界面明暗与品牌色，即时生效并自动保存 |

内容区统一填满可用宽度（不复设 `max-w-*`），表单控件局部限宽、表格自然铺满；会员与等级页内「等级与折扣」表置顶，三张规则卡按网格排布，规则卡与等级表各自保存、统一未保存守卫。

信道：`settingsGet` `settingsUpdateStore`（一次事务写 `StoreSettings` 与当前 `User`，可选 `accountProfile`）`settingsUpdateBilling` `settingsUpdateMemberRules` `settingsStaffList` `settingsStaffCreate` `settingsStaffUpdate` `settingsStaffToggle` `settingsStaffResign` `settingsStaffReinstate` `settingsStaffResignPreview`；数据存储 `storageInfo` `storageBackup` `storageListBackups` `storageRestore` `storageOpenDir` `storageOpenBackupDir` `storageChooseBackupDir` `storageResetBackupDir`。

### 6.17 全局搜索

- 入口：顶栏「查会员 / 宠物」胶囊（`Ctrl+K` / `⌘K`，`src/providers/member-lookup-provider.tsx`，全站唯一查档实现 `electron/backend/member-lookup.ts`）。

- 能力：搜会员 / 订单 / 商品，跳转对应页面。

- 信道：`searchGlobal`。

### 6.18 商业化现状（账户 / 许可 / 订阅 / 同步）

**桌面端当前为纯离线免费版，未实现许可、订阅、付费墙与数据同步。** 具体边界：

- 本地库无 `LocalAccount` / `LicenseLease` / `TrialCounter` / `SyncCursor` 表（2026-10-21 `local_only` 迁移已 DROP）；`channels.ts` / `register.ts` 中没有任何 `license:*` / `sync*` 信道；`electron/backend/` 不存在 `license-service.ts`、`sync-gateway.ts`、`billing.ts`。
- 主进程无心跳、无离线宽限降级、无写锁定；唯一登录账号即可使用全部功能。
- 云端的账户/激活码/心跳/push-pull 服务端（原 `cloud/`）已于 2026-10-27 移除，桌面端与代码库均无云端调用链路。
- 设计目标（试用 30 天 / 年付订阅 / 买断 / 离线 72h 宽限 / 按 tier 路由同步）仅存在于历史规划 `docs/plans/COMMERCIALIZATION_IMPLEMENTATION_PLAN.md`，不是现行行为。

### 6.19 支付渠道现状

- 微信 Native / 支付宝当面付 **未接入**（需商户号 + 营业执照；规划中的 `PaymentProvider` 抽象见商业化计划 §6.3）。

***

## 7. 核心业务口径

这些口径是**写死**的，不要随意更改（改前先读 P0/P1/商业化三份计划的“决策口径”章节）：

1. **金额**：整数分运算，Decimal 落库；容差 1 分（支付校验）。
2. **折扣**：`manualDiscount` 存在时**覆盖**会员折扣；`waiveAmount` 独立记录抹零（不计入 discountAmount）；券与等级折扣互斥取更优。
3. **结算**：唯一入口 `settleOrderTx`；普通购物车传 lines，待结算单（挂单 / 预约签到）额外传 `orderId`，两种模式共用计价 / 券 / 抹零 / 支付 / 库存 / 钱包 / 小票逻辑。
4. **待结算**：挂单与预约签到统一为 `PENDING Order`；取单可编辑后结算；取消为 `CANCELLED`，无库存 / 资金副作用。
5. **库存**：条件 updateMany 防超卖；批次 FEFO 出库；退款回库优先回原批次；盘点 diff 调整。
6. **退款**：`refundedAmount` 累计校验防超额；库存回库、套餐作废、余额按比例回补；优惠券恢复（已过期则恢复为 `EXPIRED`）。
7. **寄养**：押金抵充（DEPOSIT，多退到余额）；离店单事务结算。
8. **员工**：`Staff` 为唯一人员来源，关联订单 / 预约 / 寄养；老板本人不建员工档案，开单不强制选人。
9. **提醒**：幂等键 `refKey`；生日按年度区分；提醒常开，不再提供关闭总开关。
10. **试用/订阅/买断（未实施，仅设计目标）**：规划为试用 30 天、到期→只读+导出、订阅到期降级试用、买断永久、离线宽限 72h；当前版本无此机制，不要在业务代码中假设它存在。

***

## 8. 验证与自检

### 8.1 验收脚本（已移除）

早期阶段（P0/P1）在 `scripts/verify-*.ts` 下保留了 13 个端到端验收脚本，用于直接调用 `src/lib/*` 业务函数做结算/退款/库存/提醒等链路回归。这些脚本已随 2026-10-23 的仓库清理整体删除——业务逻辑已迁至 `electron/backend/*` 经 IPC 暴露，旧脚本无法直接对接主进程。

当前回归手段：
- 启动桌面端 `npm run electron:dev`，在收银台/寄养/退款/提醒等关键路径手动冒烟；
- 涉及结算链路的改动参照 8.3 节清单逐项过一遍。

### 8.2 构建自检

```bash
npm run build                       # 类型检查 + 静态导出（out/）
npm run build:win -- --dir          # 桌面端全量装配（dist/app → release/build/win-x64/win-unpacked）
PM_SMOKE=1  <launch unpacked exe>   # 冒烟：生产路径启动即退出（见 main.ts PM_SMOKE）
```

### 8.3 涉及结算链路的改动必须回归

正常结算（含混合支付/储值/现金找零）、退款回滚四向、条件 update 防超卖、预约待结算（settlePendingOrder）、寄养离店结账。

***

## 9. 上线前检查清单

> 按优先级排序。☐ = 未完成，执行后打勾。

### 9.1 代码与版本管理（最紧急）

- ☐ **首次 git 提交**：当前仓库只有 1 个 Initial commit（Create Next App），**Electron 后端 / Prisma / 全部业务代码都未提交**（`git status` 显示大量 untracked）。上线前必须先做一次完整提交，并确认 `.gitignore` 覆盖：`.next/`、`dist/`、`release/`、`*.tsbuildinfo`、`src/generated/`、`.env*`、日志（`*.log`）。

- ☑ 临时目录处理：`draft_*` 已归类删除；`.trae/`、`.claude/` 为本机 IDE 配置目录，不入库（如需提交请自行加入 `.gitignore`），构建产物 `dist/`、`release/`、`out/` 已在 `.gitignore`。

- ☐ 建立分支/标签策略与变更记录习惯（本项目靠 AI 迭代，务必留档）。

### 9.2 安全加固

- ☑ 注册制已移除预设账号，无默认密码；老板注册密码强度 ≥6 位由 zod 校验。

- ☐ 会话过期策略（better-auth 会话 7 天）确认符合预期。

- ☐ （商业化接入后）商业化解锁判定测试：试用到期/订阅到期/离线超 72h → 读写行为符合设计；当前版本无此机制。

- ☐ （商业化接入后）票据防拷贝验证：把 userData 拷到另一台机器 → 验签失败降级；当前版本无票据机制。

### 9.4 数据与合规

- ☐ 正式迁移验证：用含旧数据的 SQLite 库升级一次，老数据不丢、页面不报错（全部迁移链式通过，以 `prisma/migrations/` 实际目录为准）。

- ☑ 生产库不落演示数据：生产 `demo: false`，启动 seed 只写系统设置单例，不写账号与业务数据。

- ☐ 隐私合规：未来云端公有库的敏感字段（手机号等）加密/脱敏策略待商业化阶段确认（商业化计划 §9.2）。

- ☐ 数据导出能力给用户留出口（当前仅看板 CSV），是否需要完整数据导出工具评估。

### 9.5 发布构建

- ☐ `npm run build:win` 产出 NSIS 安装包；检查 `release/build/win-x64/` 产物体积、安装/卸载/升级路径。macOS 目标在 Mac 上用 `npm run build:mac-arm` 等。

- ☐ **Windows 代码签名证书**（避免 SmartScreen 拦截）；应用名/版本号/图标确认（`build/icon.ico`、productName「宠纪 PetEra」）。

- ☐ 打包后冒烟：`PM_SMOKE=1` 生产路径启动、空库引导、界面可正常操作。

- ☐ 全量回归：`npm run build` + `npm run build:win -- --dir` 通过，并按 8.3 节清单手动冒烟结算/退款/库存/提醒关键路径（早期 `scripts/verify-*.ts` 已移除）。

### 9.6 上线前功能决策（确认即可，不一定要改代码）

- ☐ 小票打印 / 电子小票：当前**明确不做**（设计与 UI 均无）。

- ☐ 扫码开单：P2 可选（`barcode` 已预留）。

- ☐ 微信/短信推送提醒：P1 未做（引擎结构已预留）。

- ☐ 桌面端只有老板一个登录账号；员工名册为非登录档案，不涉及入口可见性。

***

## 10. 已知缺口与明确不做

| 项                   | 状态                    |
| ------------------- | --------------------- |
| 电子小票 / 小票打印         | 电子小票已实现；实体小票打印不做（产品决策） |
| 扫码开单（扫码枪）           | P2 可选（`barcode` 字段已预留）   |
| 微信/短信推送提醒           | 未做（引擎结构已预留）           |
| 驱虫记录 / 商品批次效期提醒     | 未做（驱虫录入已实现；提醒源未扩展）  |
| 工资核算（底薪 + 提成 / 奖金扣款） | 未做（本期仅录入展示底薪与入职日期） |
| 多设备同步 / 实时冲突合并      | 未做（当前为单机本地，无同步链路）    |
| 连锁分店 / 小程序商城 / 进货采购 | P2 及以后                |
| 官方支付渠道（微信/支付宝）      | 未接入（资质 + 商户号；仅规划抽象）   |
| 桌面端许可/订阅/付费墙/数据同步  | **未接入**（2026-10-27 纯离线单机版；云端服务端已移除） |
| 云端中心                    | **已移除**（2026-10-27 随纯离线单机化删除 `cloud/`） |

***

*本手册会随项目演进更新；改代码请同步维护本文档与三份计划文档。*
