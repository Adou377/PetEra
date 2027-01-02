# 宠纪 PetEra

面向宠物店的会员、宠物、服务、商品、订单、套餐、寄养、预约、员工提成、支出管理、优惠券、智能提醒、经营看板与本地备份的统一经营管理后台（桌面单机 + 云端多租户联网双形态）。

> 品牌：「宠纪 PetEra」，slogan「宠爱有纪，经营有据」

## 两种运行形态

| 形态 | 入口 | 数据源 | 说明 |
| --- | --- | --- | --- |
| **桌面单机版** | Electron 客户端 | 本机 SQLite/libSQL（userData 目录） | 离线全功能，单店单老板；**首次注册需联网校验**，登录后日常经营离线可用 |
| **云端联网版** | 浏览器 `/cloud`（桌面端也可切换云端门店） | PostgreSQL（云端 HTTP API） | 多租户、多老板邀请、多门店切换；断网只读缓存、写操作禁用 |

两套形态复用同一份业务 handler 与信道契约（`electron/backend/*.ts` + `src/lib/contract/*`），只在传输层与数据源上分离：桌面走 IPC + SQLite，云端走 HTTP（`/api/app/<channel>`）+ PostgreSQL。云端的已鉴权请求统一经 `runWithPgRls` 在单事务内绑定 `SET LOCAL app.store_id`，配合应用层 `tenantScopedPrisma` 与数据库 RLS 双保险。

## 技术栈

- **框架**：Next.js 16.3（App Router，`output: "export"` 静态导出供桌面端加载；开发/联机版由 `next dev` 提供页面）
- **运行时**：Node 22、React 19.2.8（锁定版本）、TypeScript（strict）
- **桌面端**：Electron 44 + electron-builder 26（主进程 `electron/backend` 直连本地库，业务经 IPC 契约暴露给渲染层）
- **数据源**：双 Prisma 7 schema 分离——桌面端 SQLite/libSQL（`prisma/schema.prisma` → `src/generated/prisma`，`@prisma/adapter-libsql`）；云端 PostgreSQL（`prisma/schema.cloud.prisma` → `src/generated/prisma-pg`，`@prisma/adapter-pg`）
- **认证**：单机版 better-auth（账号 + 密码，本地会话 7 天）；云端版手机号 + 短信验证码（`local-mock` / 阿里云 PNVS，bcrypt 密码），云会话绑定 `storeId`，多店登录先签发临时令牌再选店
- **状态**：Zustand（收银台购物车、会员详情等客户端状态）
- **UI**：Tailwind CSS v4 + shadcn 风格自封装组件（`src/components/ui`）+ Base UI + motion + lucide-react + sonner
- **主题**：浅/深双主题 + 品牌色，基准色在 `src/lib/theme/color.ts` 派生全部 token；首帧防闪走 inline script，切换走「控件动画 → View Transition 圆形扩散」两段式动效，多窗口经 BroadcastChannel + storage 同步
- **校验**：zod（IPC / HTTP 契约入参校验）
- **测试**：自带轻量运行器 `npm test`（单测 + 真实临时库/handler 的 e2e）；UI 实测走真实 Electron + CDP

## 功能模块

左侧导航为「收银台 / 经营看板」直达 + 两个业务分组 + 系统设置，帮助中心固定在侧栏底部，提醒中心由顶栏铃铛进入：

| 分组 | 模块 | 路由 | 说明 |
| --- | --- | --- | --- |
| 直达 | 收银台 | `/pos` | 开单结算、挂单取单、会员查档、寄存/预约签到单结算 |
| 直达 | 经营看板 | `/dashboard` | 结果、归因与待办（与支出管理共用取数口径） |
| 直达 | 系统设置 | `/settings` | 8 个子页，见下 |
| 运营中枢 | 会员中心 | `/members` | 会员、宠物、储值、疫苗/驱虫、退卡与等级 |
| 运营中枢 | 订单中心 | `/orders` | 订单列表、详情、部分退款与整单退款 |
| 运营中枢 | 预约管理 | `/appointments` | 预约日程、状态流转与签到转待结算单 |
| 运营中枢 | 寄养管理 | `/boarding` | 笼位、入住、离店结算与押金抵充 |
| 运营中枢 | 支出管理 | `/finance` | 费用台账、录入与导出 |
| 运营中枢 | 员工提成 | `/commission` | 计提明细、员工汇总与月度结算单（草稿/确认/发放/作废） |
| 运营中枢 | 营销中心 | `/marketing` | 优惠券模板、发券与核销记录 |
| 商品货盘 | 服务管理 | `/services` | 服务分类、价格、时长与提成配置 |
| 商品货盘 | 库存管理 | `/inventory` | 商品/规格、批次效期、入库出库、盘点与预警 |
| 商品货盘 | 套餐管理 | `/packages` | 套餐类型、已售套餐卡与核销记录 |
| 辅助入口 | 提醒中心 | `/reminders` | 顶栏铃铛入口，待处理计数每 60 秒刷新，可完成/忽略 |
| 辅助入口 | 会员查档 | 顶栏输入框（`Ctrl+K` / `⌘K`） | 按姓名/宠物名/手机号/微信号检索，可载入收银台、查看档案、寄养入住、新建预约 |
| 辅助入口 | 帮助中心 | `/help` | 内置分模块操作说明 |

根路由 `/` 直接跳转 `/pos`。系统设置共 8 个子页：门店与账号 / 审计日志（仅云端模式）/ 员工名册 / 寄养计费 / 会员与等级 / 数据备份 / 云端迁移 / 界面外观（注册表见 `src/components/settings/settings-nav.ts`）。内容区填满可用宽度，会员有效期、权益、退卡规则与等级折扣合并于「会员与等级」一页；历史深链 `/settings/member-levels` 兼容到该页。桌面端可在「云端迁移」把本机单机数据一次性复制到当前空云端门店（非同步，本机数据保留为副本）。

## 目录结构

```
docs/
  manuals/DEVELOPER_MANUAL.md    开发者手册（架构、代码约定、功能手册、上线前清单）
  plans/                        多租户 PRD / 分阶段实施计划 / 全量功能点审计报告 / 门店与账号设置PRD /
                                明暗主题切换动效方案 / 会员中心与寄养管理方案 / 收银台搜索与会员查档 PRD
  reviews/                      阶段性审查记录（2026-12-31 云端多租户迭代 bug 审查）
  合规/                         个人信息合规与数据通道清单
  部署/                         生产部署与上线检查（RDS、Nginx、systemd、灰度回滚）
  组件复用规则.md               UI 组件复用强制规则（改 UI 前必读）

deploy/                          Nginx / systemd 生产配置模板
docker-compose.yml               本地 PostgreSQL 17（云端版联调库）

prisma/
  schema.prisma                  桌面端数据模型（SQLite，50 个模型）
  migrations/                    SQLite 迁移历史（桌面端启动时自动应用）
  schema.cloud.prisma            云端数据模型（PostgreSQL，含租户/邀请/幂等/审计/短信模型）
  migrations-cloud/              PostgreSQL 迁移历史（含 39 张表 RLS 策略：37 张业务表 + 2 张迁移暂存表）
  seed.ts                        CLI 种子入口（演示数据见 src/lib/db/seed.ts）

scripts/
  build.cjs                      跨平台打包编排（按目标分别装配原生依赖并调用 electron-builder）
  esbuild-electron.cjs           桌面主进程 + 后端业务打包（锁定 SQLite Client）
  esbuild-cloud-server.cjs       云端 HTTP API 打包（锁定 PostgreSQL Client，产物不含 SQLite）
  electron-prepare.cjs           装配 dist/app（静态产物 + 主进程 bundle + 目标平台原生依赖 + 迁移 SQL）
  electron-dev-launch.cjs        开发态启动 Electron（electron:dev 使用）
  cloud-server.ts                云端 HTTP API 入口（构建为 dist/cloud/server.mjs）
  prisma-cloud.cjs               跨平台云端 Prisma CLI 包装（npm run prisma:cloud -- <命令>）
  check-tenant-context.cjs       租户上下文静态守卫（禁止裸查询与请求体读取 storeId）
  check-button-reuse.cjs         裸按钮复用守卫
  libsql-bins.cjs                解析/下载目标平台 @libsql 原生二进制（支持跨架构）
  db-client.ts                   CLI 种子脚本专用 Prisma 客户端
  empty-module.cjs               esbuild 打包桩（替换 server-only）
  demo-reset/                    演示数据重置与一致性校验（main.ts / verify.ts 等）
  run-tests.cjs                  测试运行器（注入 react-server condition，串起单测与 e2e）
  ui-e2e-lib.cjs                 真实 Electron + CDP 的 UI 实测公共库

electron/
  src/main.ts                    主进程入口（app:// 协议、窗口、启动链）
  src/ipc.ts                     IPC 分发器（鉴权 + handler 路由 + 请求级租户上下文 + 幂等）
  src/preload.ts                 预加载桥（contextIsolation，含 safeStorage 离线凭据接口）
  backend/*.ts                   桌面端与云端共用业务层（直连数据库，替代 Server Action）：
                                 pos / members / member-lookup / orders / packages / boarding /
                                 appointments / services / inventory / marketing / reminders /
                                 finance / dashboard / commission / settings / storage / search /
                                 auth-service / cloud-auth / store-members / account-compliance /
                                 credential-service / binding-verify / local-bind / startup /
                                 runtime / register / serialize / prisma-stub

src/
  app/
    (app)/                       受保护业务区，按路由分模块；各模块 actions.ts 为渲染层 wrapper
                                 （原 Server Action 业务已迁至 electron/backend，经 IPC/HTTP 调用）
    (auth)/login/                桌面单机登录页（登录/注册双 Tab，含云端入口、下载入口与忘记密码）
    (auth)/cloud/                云端联网版入口（注册/登录/选店/邀请激活）
    download/                    五目标桌面安装包下载页
    legal/                       服务协议（terms）与个人信息处理告知（privacy）静态页
    layout.tsx / globals.css     根布局与全局样式
  assets/brand/                  品牌图片
  components/
    layout/                      应用骨架（app-shell / sidebar / topbar / titlebar / offline-banner /
                                 page-transition / theme-toggle / list-page / member-lookup-row）
    ui/                          基础组件（button / dialog / confirm-dialog / prompt-dialog /
                                 dynamic-form-dialog / sheet / table / tabs / select-field /
                                 search-select / date-picker / pagination / hint / ...）
    auth/ download/ help/ settings/   登录与云端账号、下载面板、帮助内容、设置页
    <module>/                    各业务模块组件（pos / members / orders / boarding / commission / ...）
    brand/                       品牌图标
  lib/
    contract/                    IPC / HTTP 契约（信道入参出参、共享类型；含 tenant / compliance /
                                 commission / member-lookup）
    ipc/                         Transport 抽象（IpcTransport / HttpTransport / DesktopRouteTransport）、
                                 invoke、channels、action、use-backend
    backend/                     云端 HTTP API（http-api.ts 复用同一注册表；pg-prisma-stub / 工厂）
    auth/factory.ts              better-auth 实例工厂
    db/                          迁移执行器 migrate.ts、引导数据 seed.ts、RLS helper pg-rls.ts、
                                 schema-version.ts、data-updated-at.ts
    theme/                       主题内核（color.ts 派生 token / inline-script.ts 防闪 /
                                 view-transition.ts 圆形扩散 / storage.ts 持久化）
    design/motion.ts             统一动效常量
    storage/actions.ts           数据存储（库信息/备份/恢复）渲染层 wrapper
    account.ts appointment.ts appointment-conflict.ts boarding.ts boarding-days.ts commission.ts
    coupon-display.ts dashboard-core.ts dashboard.ts date.ts export-csv.ts idempotency.ts ledger.ts
    member-level.ts offline-cache.ts offline-credential.ts reconciliation.ts reminders.ts
    request-context.ts sms-code.ts staff.ts tenant-db.ts tenant-cache.ts window-close-guard.ts
    prisma.ts prisma-factory.ts utils.ts ...   核心业务逻辑（与 electron/backend/*.ts 共用）
  providers/                     React 上下文（auth / member-lookup / offline / theme / window-close）
  stores/                        Zustand 客户端状态（pos-cart、member-detail）
  generated/prisma/              SQLite Prisma Client（生成物，不提交）
  generated/prisma-pg/           PostgreSQL Prisma Client（生成物，不提交）
```

## 快速开始

前置：Node 22 + npm。

```bash
# 1. 安装依赖
npm install

# 2. 生成 SQLite Prisma Client（首次，或 schema 变更后）
npm run prisma:generate:sqlite

# 3. 启动桌面单机版（Electron 主进程 + 本地库）
npm run electron:dev
```

> 桌面端是单机版的唯一运行形态（静态导出页面无独立后端，业务经 IPC 进入主进程）。浏览器仅用于访问联机版页面（`/cloud`、`/download`、`/legal/*`），需先启动云端 API，见下文「本地测试联网版」。浏览器直接打开 `/login` 只能登录云端门店，不能注册或登录本机账号。

桌面端首次启动会自动执行启动链：**迁移 → 引导数据 → 智能提醒扫描 → 过期券 / 套餐状态同步**（见 `electron/backend/startup.ts`），无需手动建库。

需要改动数据模型时（CLI 场景）：

```bash
# 复制 .env.example 为 .env.local（提供 DATABASE_URL，指向开发库 prisma/dev.db）
npx prisma migrate dev

# （可选）向开发库填充演示种子数据
npx prisma db seed

# （可选）重置为完整模拟数据：清空业务数据（保留登录账号与门店设置），按时间线模拟两年运营数据
npm run seed:demo
```

### 演示数据重置工具

开发 / 演示场景可用 `scripts/demo-reset/` 一键重建一套贴近真实运营的完整数据（覆盖会员、订单、套餐、寄养、库存、优惠券、提成、费用等全部功能模块）：

```bash
# 重置并重新模拟（保留登录账号与系统设置，其余业务数据清空后重灌）
npm run seed:demo

# 数据一致性校验（订单金额勾稽、余额=流水合计、库存=末次流水、批次合计=库存、各状态覆盖等）
npm run seed:demo:verify
```

说明：

- 时间线为 2025-01 至当天，会员 220 名，订单、套餐、寄养、库存、优惠券、提成结算与费用按月份增长并带周末波动；
- 登录账号与「系统设置」单例不受影响；重置前请确认没有需要保留的业务数据（重置会清空全部业务表）；
- 会员等级、折扣率等配置沿用代码内置默认五级（基础 / 白银 / 黄金 / 白金 / 黑金）；
- 智能提醒不直接灌入，由应用启动时的提醒引擎自动扫描生成（疫苗/驱虫过期、低库存、寄养逾期、会员到期等数据源已就位）。

> 桌面端运行不依赖 `.env.local`：启动时在 userData 目录生成数据库，并自动生成 `BETTER_AUTH_SECRET`。`.env.local` 仅 CLI 脚本 / Prisma 命令需要。

进入登录页。**首次使用请在「注册」Tab 注册老板账号**（手机号或邮箱 + 密码，仅格式校验不发验证码；首次注册需联网校验，断网时提示连接网络后重试）。门店初始化完成后注册通道关闭（提示“本店已初始化，请使用老板账号登录”）；系统只保留这一个登录账号，员工改为「设置 → 员工名册」中的非登录档案。本地会话 7 天，重启免登录；忘记密码需联网在登录页走云端短信验证码重置，断网时禁用并提示「重置密码需联网，请连接网络后重试」。

> 上述登录/注册为**桌面单机版**流程（本地 SQLite）。云端多租户账号走手机号 + 短信验证码，见下节。

## 本地测试联网版（云端 API + 浏览器）

联机版由「PostgreSQL 17 + 云端 HTTP API（`dist/cloud/server.mjs`）+ Next 页面（`/cloud`）」三部分组成。云端 API 与桌面端复用同一份业务 handler 与注册表，只是打包时把数据源 alias 锁定为 PostgreSQL Client（见 `scripts/esbuild-cloud-server.cjs`）。

### 前置条件

- Node 22、Docker Desktop 已启动
- `npm install` 已完成
- `.env.local` 已从 `.env.example` 复制，关键项（桌面端 `DATABASE_URL` 指向 `prisma/dev.db` 保持不变）：

```dotenv
# 云端 PostgreSQL（与桌面 SQLite 分离，避免两套 schema 互相覆盖）
CLOUD_DATABASE_URL="postgresql://petera:petera-dev-only@127.0.0.1:5432/petera_cloud?schema=public"
# 运行时优先使用 NOBYPASSRLS 账号；未配置时回落 CLOUD_DATABASE_URL（超级用户，绕过 RLS）
CLOUD_APP_DATABASE_URL="postgresql://petera_app:petera-app-dev-only@127.0.0.1:5432/petera_cloud?schema=public"
# 仅本地生成/校验云端迁移时使用，生产不需要
CLOUD_SHADOW_DATABASE_URL="postgresql://petera:petera-dev-only@127.0.0.1:5432/petera_cloud_shadow?schema=public"
# 本地联调短信验证码：三项同时满足才启用 mock（非生产 + ALLOW_SMS_MOCK=true + local-mock）
SMS_PROVIDER="local-mock"
ALLOW_SMS_MOCK="true"
# 浏览器 /cloud 请求的云端 API 地址（Next 构建/开发期注入，桌面端忽略）
NEXT_PUBLIC_CLOUD_API_URL="http://127.0.0.1:3001"
```

### 启动链路

```bash
# 1. 启动本地 PostgreSQL（postgres:17-alpine，127.0.0.1:5432，数据卷 petera-pg-data）
docker compose up -d postgres
docker compose ps                      # 确认 petera-cloud-pg 为 running / healthy

# 2. 生成云端 Prisma Client 并应用迁移（首次或 schema 变更后）
npm run prisma:generate:cloud
npm run prisma:cloud -- migrate deploy
npm run prisma:cloud -- migrate status # 期望：Database schema is up to date!

# 3. 构建并启动云端 HTTP API（等价于 cloud:build + node dist/cloud/server.mjs）
#    默认监听 127.0.0.1:3001，读取 .env.local
npm run cloud:start

# 4. 另开一个终端启动 Web 页面（Next 开发服务器）
npm run dev
```

> **必须运行打包产物 `dist/cloud/server.mjs`**：`prisma:cloud` 以外的 tsx 直跑会按 tsconfig 别名解析到 SQLite，连不到 PG。改过后端代码后重新执行 `npm run cloud:build`（或直接 `npm run cloud:start`）；已构建过可用 `npm run cloud:serve` 只启动。

> 若配置了 `CLOUD_APP_DATABASE_URL`，本地 PG 需先创建 `petera_app` 角色（`NOSUPERUSER NOBYPASSRLS`）并按 `docs/部署/生产部署与上线检查.md` §2 授权，否则云端 API 会因连接失败拒绝启动；仅联调阶段可先不配该项，回落 `petera` 超级用户绕过 RLS。

### 验证与体验

```bash
# 健康检查
curl http://127.0.0.1:3001/api/health          # 期望 {"ok":true}
```

1. 浏览器打开 `http://localhost:3000/cloud/`。
2. 默认停在「云端登录」页签；切到「注册并开店」→ 填手机号 → 点「获取验证码」：页面出现「测试环境验证码：xxxxxx」提示条，API 终端同步打印 `[sms:mock] REGISTER <手机号> 验证码：xxxxxx`（`devCode` 仅非生产构建返回，生产构建编译期剔除）。
3. 填验证码、姓名、门店名、密码（≥8 位含字母与数字）、勾选协议 → 「注册并创建门店」，成功后进入业务页。
4. 其他联机流程：`云端登录`、设置 → 门店与账号 → 邀请老板（复制邀请链接，在 `/cloud?invite=<key>` 激活）、新建门店与顶栏切换门店；切换门店会清空购物车/会员详情/最近搜索缓存。
5. 数据核对：云端数据在 PG（`docker compose exec postgres psql -U petera -d petera_cloud -c '\dt'` 可见 50 张表：41 张基线业务表 + 6 张租户/合规/审计/短信模型 + 3 张迁移/设备凭据模型），桌面单机数据仍在 `prisma/dev.db`，两库互不影响。

### 本地联调注意事项

- **短信通道**：开发联调默认 `SMS_PROVIDER=local-mock` + `ALLOW_SMS_MOCK=true`（三重护栏，验证码写入 devCode）；生产仅支持 `SMS_PROVIDER=aliyun-pnvs`，已接入阿里云 PNVS `SendSmsVerifyCode` / `CheckSmsVerifyCode`（RPC 签名、托管生成与核验，凭据为 `PNVS_*`，可选 `PNVS_SCHEME_NAME` / `PNVS_ENDPOINT`）。`NODE_ENV=production` 下出现 `local-mock`、`ALLOW_SMS_MOCK=true`、缺省 provider、缺凭据或未支持通道（如 `aliyun-sms`）都会在启动期 fail-fast 拒绝启动；生产模板见 `.env.production.example`。
- **CORS**：本地跨端口（`localhost:3000` → `127.0.0.1:3001`）默认放行 `http://localhost:3000` 与 `http://127.0.0.1:3000`；桌面端生产源 `app://bundle` 始终放行（无 cookie，鉴权只认 Bearer token）；其他来源需设置 `CLOUD_ALLOWED_ORIGINS`。生产同源经 Nginx 反代，无需 CORS。
- **RLS**：本地 `CLOUD_DATABASE_URL` 用的是 `petera`（容器超级用户，绕过 RLS），方便联调；RLS 策略已对 39 张表启用（`prisma/migrations-cloud/20261230113000_tenant_rls` 的 37 张业务表 + `20270101000000_local_import_jobs` 的 2 张迁移暂存表），用 `petera_app`（NOBYPASSRLS）验证。云端 HTTP 服务（`npm run cloud:serve`）优先使用 `CLOUD_APP_DATABASE_URL`，每个已鉴权请求经 `runWithPgRls` 在单事务内 `SET LOCAL app.store_id`（见 `src/lib/db/pg-rls.ts`），未绑定 RLS 事务的查询会被 pg-prisma-stub 直接拒绝；真实 PG 回归见 `npm run test:cloud-pg`。
- **停止 / 重置**：`Ctrl+C` 停服务；`docker compose down` 停库（保留数据卷）；`docker compose down -v` 清空数据卷后需重新 `npm run prisma:cloud -- migrate deploy`。下次开发生成本地库若缺 shadow 库，可先 `docker compose exec postgres createdb -U petera petera_cloud_shadow`。

### 桌面端（Electron）联调云端

桌面端已按运行模式混合路由（`src/lib/ipc/client.ts` 的 `DesktopRouteTransport`）：

- `cloud:*`、`invitation:*`（`cloud:issueOfflineCredential` 除外）始终走 HTTP → 云端 API；
- 选「云端门店」后（`localStorage["petera.desktop.mode"] = CLOUD`），业务信道走 HTTP，`auth:*`、`storage:*`、`cloud:issueOfflineCredential` 仍走本地 IPC；
- 未选模式或选「本机使用」（`LOCAL`）时，业务信道走本地 SQLite（IPC）。

**云端 API 地址解析优先级**：`config.json.cloudApiUrl` > 环境变量 `PETERA_CLOUD_API_URL` > 未打包开发默认 `http://127.0.0.1:3001`。打包产物未配置时云端信道会明确报「未配置云端 API 地址」，不会静默写本地库。

**D-10「本机使用」**：`/cloud` 登录/注册成功后点「本机使用」→ 桌面专属 IPC `cloud:issueOfflineCredential`（携带云端 token）→ 主进程向云端 `cloud:getSession` 复核账号/门店/成员状态 → 镜像最小本地身份行（同手机号复用既有本地用户）、把 `local-store` 旧单机数据迁到云端租户 ID、签发本地长期 Session 与 safeStorage 离线凭据；本机已绑定其他 `(userId, storeId)` 时拒绝重复绑定。之后断网启动可凭离线凭据进入本机数据。

联调方式：保持 `npm run cloud:start` 运行，另开终端执行 `npm run electron:dev`（开发态默认 API 即 `http://127.0.0.1:3001`），从登录页进入「云端门店登录 / 注册」走完整流程。**云端模式持久登录**：桌面端云端会话 token 经 Electron `safeStorage` 加密存 `userData/cloud-session.enc`，重启应用自动恢复登录并在启动时向云端 `cloud:getSession` 复核（会话失效自动清理并回登录页）；退出登录、会话失效、切换本机使用均会清除该文件。浏览器端仍为 `sessionStorage` 会话级；本机模式凭离线凭据与本地会话同样重启免登录。

```bash
# 真实 Electron + CDP 自动验证（需 PG 就绪并已构建 build / esbuild:electron / electron:prepare / cloud:build）
# 脚本会自起云端 API 于 127.0.0.1:3101，覆盖云端模式持久登录/退出清理与本机绑定，跑完清理测试数据
npm run test:desktop-cloud
```

## 核心业务约定

- **日期**：业务日期一律按本地自然日 `yyyy-MM-dd`（`formatLocalDate`），禁止用 `toISOString()` 截取。
- **金额**：内部一律用「分」（Int）运算，落库转 `Decimal(10,2)`，避免浮点误差。
- **会员等级**：由「单笔充值本金」判定并落库（`Member.memberLevel`）；等级数量（至少 1 个）、名称、充值/保级门槛与折扣由 `StoreSettings.memberLevelConfig` 配置，按门槛升序评级；服务、商品、寄养费按等级折扣，套餐按原价；券抵扣与会员折扣互斥取更优。
- **订单**：`Order` + `OrderItem` + `PaymentRecord`，支持服务 / 商品 / 寄养费 / 套餐核销 / 套餐购买混合结算；挂单与预约签到统一为 `PENDING` 订单，在收银台「待结算」列表取单结算。**寄养离店时可选附加消费（洗护 / 美容 / 商品），与寄养费合并为同一张订单、同一次结算、一张小票**（`BOARDING_FEE` 行 + `SERVICE` / `PRODUCT` 行，押金按 `DEPOSIT` 抵充）。
- **退款**：行级退款（`OrderItem.paidAmount` 在结算时按行分摊整单优惠 / 券 / 抹零；`refundedAmount` / `refundedQuantity` 累计追踪）。按明细行退数量 / 金额，支持多次部分退款；商品按退款数量精确回库（`RETURN_IN`，按规格回溯批次）；储值 / 押金抵充部分按累计比例退回余额，外付部分记为线下退还。整单退完才恢复支付记录与优惠券；套餐卡按「订单 + 行退款张数」从该订单 ACTIVE 卡池精确作废（多张购买不会只作废首张），核销过的退款同步冲销 `PackageRedemption`、返还次数，未过期的 `USED_UP` 卡恢复 `ACTIVE`。每次退款写入 `RefundRecord` / `RefundItem` 可审计。
- **寄养**：押金抵充费用（`DEPOSIT`），多退到会员余额；计费天数统一由 `src/lib/boarding-days.ts` 的 `boardingDays()` 计算（当天入住当天离店=1 天）；离店登记在同一事务内生成只含 `BOARDING_FEE` 的待结算单并释放笼位（到收银台可追加洗护 / 美容 / 商品 / 套餐等附加消费，合并为同一张单结算），收银台也可携寄养草稿在结算事务内校验在住后关单，失败整体回滚。
- **并发**：库存扣减用条件 `updateMany`（`where stock >= quantity`）避免超卖；入库 / 回库一律原子 `increment`，禁止读改写。
- **品牌**：商品只使用 `brandId` 关联 `Brand` 主数据，不再维护自由文本品牌。
- **看板与支出**：利润 / 收入口径唯一实现 `src/lib/dashboard-core.ts`；营业额 = `Σ(order.actualAmount − refundedAmount)`；采购类支出不进利润表，计入利润的支出 = 台账合计 − 采购类。

## 鉴权与账号

- **客户端守卫**：`src/app/(app)/layout.tsx` 包 `AuthGuard`（`src/providers/auth-provider.tsx`），未登录 `router.replace("/login")`。
- **服务端鉴权**：桌面 IPC dispatcher 与云端 HTTP API 统一校验会话并注入请求级租户上下文（`src/lib/request-context.ts`）；租户 `storeId` 只能来自服务端会话，请求体/查询里的 `storeId` 一律忽略，业务查询经 `tenantScopedPrisma`（`src/lib/tenant-db.ts`）自动注入。资金/库存类写操作按 `(storeId, opId)` 幂等（`src/lib/idempotency.ts`）。
- **单机版账号**：只有老板一个登录账号，首次注册需联网校验，注册通道在门店初始化后关闭；员工是「设置 → 员工名册」中的业务档案，不参与登录。本地会话 7 天；忘记密码必须在登录页联网走云端短信验证码重置（`cloud:requestPasswordReset` + `cloud:resetPassword`，11 位手机号，新密码 ≥8 位且含字母与数字，成功后吊销全部会话）；断网时禁用并提示「重置密码需联网，请连接网络后重试」，本地重置码文件流程已下线。
- **云端版账号**：手机号规范化后全局唯一；注册单事务建 `User + Store + StoreMember + Account + Session + StoreSettings`，重复注册返回「该手机号已注册，请直接登录」且不产生孤儿数据。验证码 10 分钟有效、5 次尝试上限、60 秒重发间隔、IP 频控、一次性消费；邀请阶段不发验证码（邀请 30 天有效），激活时校验激活手机号 == 邀请手机号。同一账号可管理多家门店，多店登录只签发临时令牌，选店后才签发绑定 `storeId` 的正式会话；门店至少保留一名 OWNER，移除成员/切换门店/注销账号均写 `AuditLog` 并清理客户端缓存。

## 脚本

> 所有命令在仓库根目录执行。Windows / macOS / Linux 通用，无需手工设环境变量（测试运行器内部注入 `--conditions=react-server`）。

### 日常开发

| 命令 | 用途 |
| --- | --- |
| `npm run electron:dev` | **主入口**：启动桌面单机版（next dev + esbuild 主进程 + Electron） |
| `npm run dev` | 裸 Next 开发服务器，只用于浏览器联机版页面（`/cloud`、`/download`、`/legal`） |
| `npm run seed:demo` | 重置并重灌演示数据（清业务表，保留登录账号与系统设置） |
| `npm run seed:demo:verify` | 演示数据一致性校验 |

### 质量门禁

| 命令 | 用途 |
| --- | --- |
| `npm run lint` | 总门禁：ESLint + 裸按钮守卫 + 租户上下文守卫 |
| `npm run lint:button` | 单独跑裸按钮复用检查 |
| `npm run lint:tenant` | 单独跑租户上下文检查（禁止裸查询 / 请求体读 `storeId`） |
| `npm run build` | Next 静态导出（产物 `out/`） |
| `npm run esbuild:electron` | 打包 Electron 主进程 + 后端 |
| `npm run electron:prepare` | 装配 `dist/app`（UI 实测前置：`build` → `esbuild:electron` → `electron:prepare`） |

### 测试

| 命令 | 用途 |
| --- | --- |
| `npm test` | 全部（单测 + e2e） |
| `npm run test:unit` | 仅纯函数单测 |
| `npm run test:e2e` | 仅真实临时库 / handler 的 e2e |
| `npm run test:cloud-pg` | 真实 PostgreSQL 云端回归（需 docker PG，默认不并入 `npm test`） |
| `npm run test:desktop-cloud` | 真实 Electron + CDP 验证桌面端云端模式（需 PG + 已构建产物） |

### 打包发布（electron-builder）

| 命令 | 目标 |
| --- | --- |
| `npm run build:win` | Windows x64 NSIS 安装包（**当前主机可打**） |
| `npm run build:win-arm64` | Windows ARM64 NSIS |
| `npm run build:mac-intel` | Intel Mac dmg + zip（仅 macOS 主机） |
| `npm run build:mac-arm` | Apple Silicon dmg + zip（仅 macOS 主机） |
| `npm run build:mac-universal` | macOS 通用包（仅 macOS 主机） |

常用选项：`--dir`（只出未打包目录）、`--skip-next`（复用已有 `out/`）、`-- <额外参数>`（透传给 electron-builder）。

```bash
npm run build:win -- --dir --skip-next
```

### 云端 API（本地联调 / 部署产物）

| 命令 | 用途 |
| --- | --- |
| `npm run cloud:start` | `cloud:build` + 启动 `dist/cloud/server.mjs`（一条命令，本地联调用） |
| `npm run cloud:build` | 仅打包云端 HTTP API → `dist/cloud/server.mjs` |
| `npm run cloud:serve` | 仅启动已构建产物（默认 `127.0.0.1:3001`） |

### 数据库与代码生成

| 命令 | 用途 |
| --- | --- |
| `npm run prisma:generate:sqlite` | 生成桌面 SQLite Client（首次 / schema 变更） |
| `npm run prisma:generate:cloud` | 生成云端 PostgreSQL Client |
| `npm run prisma:generate:all` | 两个 Client 都生成 |
| `npm run prisma:cloud -- migrate deploy` | 云端 PG 迁移（`migrate dev` / `status` / `diff` 同理，参数透传） |
| `npm run gen:import-schema` | 从云端 schema 重生成导入白名单 `src/lib/contract/tenant-import-schema.ts` |
| `npm run clean:next` | 清理 `.next`（`build:*` 内部调用，一般不用手跑） |

> 已移除 `build:all`：它把 win + 两个 mac 目标串在一条命令里，而 mac 目标必须在 macOS 主机构建，任何单机都跑不完。需要多目标请分平台分别执行上表命令。

> 跨架构提示：在 Intel Mac 上执行 `npm run build:mac-arm` 即可打出 ARM 版 dmg（Electron 二进制按目标架构下载、原生二进制由脚本自动解析），无需 Apple Silicon 机器。Windows 主机仅支持 `build:win*`，macOS 目标必须在 macOS 上构建（electron-builder 的签名 / dmg / lipo 依赖 macOS 工具链）。产物输出到 `release/build/<target>/`，五目标都走同一入口 `node scripts/build.cjs <target>`，按目标自动装配对应平台的原生二进制。

**跨架构原理**：`@libsql` 的 `.node` 二进制按平台/架构拆包，`npm install` 只装本机那份。`libsql-bins.cjs` 会按目标平台解析二进制（本机已安装 → `node_modules/.cache/libsql-native` 缓存 → 通过 `npm pack` 自动下载），再由 `electron-prepare.cjs` 注入 `dist/app`，并在生成的 `dist/app/package.json` 中声明依赖，避免 electron-builder 的依赖收集器回退到项目根 `node_modules` 而打错二进制。

> 提醒扫描常开、无总开关，由桌面端启动时自动执行（见 `electron/backend/startup.ts`），也可在提醒中心点击「立即扫描」手动触发。

## Electron 桌面端

Next.js 以 `output: "export"` 静态导出，生产环境由主进程注册特权自定义协议 `app://`（标准源，映射到装配目录 `renderer/`），窗口加载 `app://bundle/index.html`，无 HTTP 服务器。之所以不用 `file://`：file 源下 Next 客户端路由的绝对路径（RSC payload、`/_next` 资源）会被解析到盘符根，导致跳转失败。开发模式仍加载 `next dev` 的 localhost。业务层由主进程 `electron/backend` 直连本地 libSQL 库，经 preload 桥（contextIsolation）暴露 IPC（契约见 `src/lib/contract/`、`src/lib/ipc/`）。

- **主题切换**：浅色 / 深色 / 跟随系统 + 品牌色（预置色板与自定义 HEX），由 `src/lib/theme/color.ts` 的 `deriveTokens` 从基准色派生全部 CSS 变量；`src/providers/theme-provider.tsx` 命令式写入 `<html>` 的 `.dark` 与 CSS 变量，不走 React 渲染；首帧防闪由 `src/lib/theme/inline-script.ts` 完成；切换动效为两段式（控件图标动画约 220ms → `startViewTransition` 圆形扩散；圆心与半径按视口百分比写入 clip-path，不作 dpr 换算，并带 1.25 倍过扫描），多窗口通过 BroadcastChannel + storage 同步。
- **关闭保护**：主进程拦截 `close` / `before-quit` → 向渲染进程发 `win:close-requested` → 存在未保存改动时由应用内 `ConfirmDialog` 确认 → 回传 `win:confirm-close` 放行关闭（守卫 `src/lib/window-close-guard.ts`，常驻协调器 `src/providers/window-close-provider.tsx`）；不使用 `beforeunload`（会触发 Chromium 原生弹窗）。
- **UI 规范**：写 UI 前必读 `docs/组件复用规则.md`；弹窗按场景选型（`Dialog` / `ConfirmDialog` / `PromptDialog` / `DynamicFormDialog` / `Sheet`），禁止 `window.confirm/alert/prompt`，轻提示统一用 `toast`。

> 打包配置见 `package.json` 的 `build` 字段（图标 `build/icon.ico`，输出目录 `release/`，工作目录 `dist/app`）。

## 部署

**桌面端（主分发形态）**：按目标平台执行 `npm run build:win` / `build:mac-arm` 等产出安装包（见上表，产物在 `release/build/<target>/`）。数据、认证、业务全部在主进程本地完成，无外部服务依赖；安装包上传到下载页 `/download` 配置的地址前缀（`NEXT_PUBLIC_DOWNLOAD_BASE_URL`）。

**云端联网版**：`npm run cloud:build` 产出 `dist/cloud/server.mjs`，部署在 Node 22 + Nginx（HTTPS 反代 `/api`）+ 阿里云 RDS PostgreSQL 环境；静态页面 `out/` 可托管 `/cloud`、`/download`、`/legal/*`，构建时用 `NEXT_PUBLIC_CLOUD_API_URL` 注入 API 地址。完整步骤、RDS 分权（`petera_app` NOBYPASSRLS）、监控告警、灰度回滚见 [生产部署与上线检查](docs/部署/生产部署与上线检查.md)。

**关于静态导出 `out/`**：桌面端产物由 Electron 经 `app://` 协议加载；纯静态服务器不能承载桌面业务（无 IPC）。若独立部署浏览器联机版，静态页面需能访问云端 HTTP API 才能登录与操作。

## 文档

- [组件复用规则](docs/组件复用规则.md)：UI 组件复用强制规则（改 UI 前必读）
- [开发者手册](docs/manuals/DEVELOPER_MANUAL.md)：运行时架构、代码约定、按模块功能手册、核心口径、测试与上线前检查清单
- [全量功能点审计报告](docs/plans/全量功能点审计报告.md)：业务模块全量审计与修复记录
- [多租户联网版与账号体系 PRD](docs/plans/多租户联网版与账号体系PRD.md) / [分阶段实施计划与执行记录](docs/plans/多租户联网版分阶段实施计划.md)
- [个人信息合规与数据通道清单](docs/合规/个人信息合规与数据通道清单.md) / [生产部署与上线检查](docs/部署/生产部署与上线检查.md)
- [明暗主题切换动效方案](docs/plans/明暗主题切换动效方案.md) / [门店与账号设置 PRD](docs/plans/门店与账号设置PRD.md)
- [会员中心 UI 落地 spec](docs/plans/会员中心UI落地spec.md) / [寄养管理功能增强设计方案](docs/plans/寄养管理功能增强设计方案.md) / [收银台搜索功能重设计](docs/plans/收银台搜索功能重设计.md)
