# 宠纪 PetEra

面向宠物店的会员、宠物、服务、商品、订单、套餐、寄养、预约、财务费用、优惠券、智能提醒与本地备份的统一经营管理后台（离线单机、单店单老板）。

> 品牌：「宠纪 PetEra」，slogan「宠爱有纪，经营有据」

## 技术栈

- **框架**：Next.js 16（App Router，静态导出供桌面端加载）
- **运行时**：React 19、TypeScript（strict）
- **桌面端**：Electron 44（主进程 `electron/backend` 直连本地库，业务经 IPC 契约暴露给渲染层）
- **数据库**：libSQL / SQLite 本地文件库（Prisma 7 + `@prisma/adapter-libsql`），数据全部存放于本机
- **认证**：better-auth（手机号或邮箱 + bcrypt，本地会话 7 天，token 经 IPC 透传，无 HTTP cookie）
- **状态**：Zustand（收银台购物车、会员详情等客户端状态）
- **UI**：Tailwind CSS v4 + shadcn 风格组件 + Base UI + motion
- **校验**：zod（IPC 契约入参校验）
- **通知**：sonner

## 功能模块

左侧导航按「收银台 / 经营看板」直达 + 两个业务分组：

| 分组 | 模块 | 路由 |
| --- | --- | --- |
| 直达 | 收银台 | `/pos` |
| 直达 | 经营看板 | `/dashboard` |
| 运营中枢 | 会员中心 | `/members` |
| 运营中枢 | 订单中心 | `/orders` |
| 运营中枢 | 预约管理 | `/appointments` |
| 运营中枢 | 寄养管理 | `/boarding` |
| 运营中枢 | 财务管理 | `/finance` |
| 运营中枢 | 营销中心 | `/marketing` |
| 商品货盘 | 服务管理 | `/services` |
| 商品货盘 | 库存管理 | `/inventory` |
| 商品货盘 | 套餐管理 | `/packages` |
| 直达 | 系统设置 | `/settings` |
| — | 全局搜索 | 顶栏命令面板（无独立路由） |

系统设置共 6 个子页：门店信息 / 收银与提醒 / 会员规则 / 等级与折扣 / 员工名册 / 存储与备份。

## 目录结构

```
docs/
  plans/                      开发计划与方案（P0 / P1 / 商业化历史 / Apple HIG UI 重构 / IPC 重构）
  manuals/DEVELOPER_MANUAL.md 开发者手册（架构、代码约定、功能手册、上线前清单）
  research/                   竞品对比研究报告

prisma/
  schema.prisma               数据模型（会员/宠物/订单/套餐/寄养/员工名册等）
  migrations/                 迁移历史（桌面端启动时自动应用）
  seed.ts                     CLI 种子入口（演示数据见 src/lib/db/seed.ts）

scripts/
  esbuild-electron.cjs        主进程 + 后端业务打包（esbuild）
  electron-prepare.cjs        装配 dist/app（静态产物 + 主进程 bundle + 原生依赖 + 迁移 SQL）
  db-client.ts                脚本侧数据库客户端
  empty-module.cjs / server-only-stub.cjs   打包桩模块

electron/
  src/main.ts                 主进程入口（app:// 协议、窗口、启动链）
  src/ipc.ts                  IPC 分发器（鉴权 + handler 路由）
  src/preload.ts              预加载桥（contextIsolation）
  backend/*.ts                桌面端业务层（直连 libSQL，替代 Server Action）：
                              pos / members / orders / packages / boarding / appointments /
                              services / inventory / marketing / reminders /
                              finance / dashboard / settings / storage / search /
                              auth-service / startup / runtime / register / serialize /
                              prisma-stub（打包桩）

src/
  app/
    (app)/                    受保护业务区，按路由分模块，每个模块含 page.tsx + actions.ts
      <module>/actions.ts     渲染层 wrapper（原 Server Action 业务已迁至 electron/backend，经 IPC 调用）
    (auth)/login/             登录页（登录/注册双 Tab，注册制）
    layout.tsx / globals.css  根布局与全局样式
  assets/brand/               品牌图片
  components/
    layout/                   应用骨架（app-shell / sidebar / topbar / page-transition）
    ui/                       基础组件（button / dialog / table / collapse / sheet / tabs / ...）
    <module>/                 各业务模块组件（pos / members / orders / boarding / ...）
    brand/  auth/             品牌图标与登录组件
  lib/
    contract/                 IPC 契约（信道、入参/出参，共享类型）
    ipc/                      IPC 客户端桥接（invoke、会话 token、use-backend）
    auth/                     better-auth 实例工厂
    db/                       迁移执行器（migrate.ts）+ 引导数据（seed.ts）
    storage/actions.ts        数据存储（库信息/备份/恢复）渲染层 wrapper
    design/motion.ts          统一动效常量
    account.ts / appointment.ts / boarding.ts / dashboard.ts / export-csv.ts /
    ledger.ts / member-level.ts /
    prisma.ts / prisma-factory.ts / reminders.ts /
    utils.ts                  核心业务逻辑（与 electron/backend/*.ts 共用）
  providers/                  React 上下文（auth-provider 登录态 + AuthGuard）
  stores/                     Zustand 客户端状态（pos-cart、member-detail）
  generated/prisma/           Prisma Client（生成物，不提交）
```

## 快速开始

```
# 1. 安装依赖
npm install

# 2. 生成 Prisma Client（首次，或 schema 变更后）
npx prisma generate

# 3. 启动（桌面端是唯一可运行形态，业务经 IPC 可用）
npm run electron:dev        # 通用
npm run mac:dev             # macOS
```

> 本项目不支持浏览器启动：页面没有独立后端，纯浏览器无 IPC，业务调用会报"仅支持桌面版"。

桌面端首次启动会自动执行启动链：**迁移 → 引导数据 → 智能提醒扫描 → 过期券 / 套餐状态同步**（见 `electron/backend/startup.ts`），无需手动建库。

需要改动数据模型时（CLI 场景）：

```
# 复制 .env.example 为 .env.local（提供 DATABASE_URL，指向开发库 prisma/dev.db）
npx prisma migrate dev

# （可选）向开发库填充演示种子数据
npx prisma db seed
```

> 桌面端运行不依赖 `.env.local`：启动时在 userData 目录生成数据库，并自动生成 `BETTER_AUTH_SECRET`。`.env.local` 仅 CLI 脚本 / Prisma 命令需要。

进入登录页。**首次使用请在「注册」Tab 注册老板账号**（手机号或邮箱 + 密码，仅格式校验不发验证码）。门店初始化完成后注册通道关闭（提示“本店已初始化，请使用老板账号登录”）；系统只保留这一个登录账号，员工改为「设置 → 员工名册」中的非登录档案。

## 核心业务约定

- **金额**：内部一律用「分」（Int）运算，落库转 `Decimal(10,2)`，避免浮点误差。
- **会员等级**：由「单笔充值本金」判定并落库（`Member.memberLevel`）；等级数量、名称、门槛与折扣由 `StoreSettings.memberLevelConfig` 配置，按门槛升序评级；服务 / 商品分别打折，套餐与寄养按原价。
- **订单**：`Order` + `OrderItem` + `PaymentRecord`，支持服务 / 商品 / 寄养费 / 套餐核销 / 套餐购买混合结算；挂单与预约签到统一为 `PENDING` 订单，在收银台「待结算」列表取单结算。
- **退款**：`Order.refundedAmount` 累计追踪，部分退款时校验「已退 + 本次 ≤ 实付」，避免超额退款；退货回库写 `RETURN_IN` 日志。
- **寄养**：押金抵充费用（`DEPOSIT`），多退到会员余额；离店结算与记账在同一事务内完成，保证「钱 / 笼位 / 记录」一致。
- **并发**：库存扣减用条件 `updateMany`（`where stock >= quantity`），避免超卖。
- **品牌**：商品只使用 `brandId` 关联 `Brand` 主数据，不再维护自由文本品牌。

## 鉴权与账号

- 客户端守卫：`src/app/(app)/layout.tsx` 包 `AuthGuard`（`providers/auth-provider.tsx`），未登录 `router.replace("/login")`。
- 主进程鉴权：IPC dispatcher 统一校验登录（`auth.user.id → ctx.userId`）；登录后即拥有全部业务功能，不再区分角色与权限点。
- 账号：只有老板一个登录账号；忘记密码时在登录页点击「忘记密码」，系统会把一次性重置码写入本地数据目录，读取文件并设置新密码，成功后全部旧会话失效。员工是「设置 → 员工名册」中的业务档案，不参与登录。

## 脚本

```
npm run build              # Next 静态导出（产物 out/）
npm run lint               # ESLint
npm run clean:next         # 清理 .next

npm run esbuild:electron   # esbuild 打包 electron 主进程
npm run electron:prepare   # 装配 dist/app（静态产物 + 主进程 + 原生依赖）
npm run electron:dev       # 开发：next dev + esbuild 打包主进程 + 启动 Electron
npm run electron:dir       # 产出未打包目录（release/<平台>-unpacked）
npm run electron:build     # 构建安装包（Windows NSIS / macOS dmg+zip）

npm run mac:dev            # macOS 开发调试（等价 electron:dev）
npm run mac:dir            # macOS 未打包目录（release/mac*）
npm run mac:build          # macOS 安装包 dmg + zip（release/）
```

> 提醒扫描由桌面端启动时自动执行（见 `electron/backend/startup.ts`），也可在「设置 → 收银与提醒」中控制。

## Electron 桌面端

Next.js 以 `output: "export"` 静态导出，生产环境由主进程注册特权自定义协议 `app://`（标准源，映射到装配目录 `renderer/`），窗口加载 `app://bundle/index.html`，无 HTTP 服务器。之所以不用 `file://`：file 源下 Next 客户端路由的绝对路径（RSC payload、`/_next` 资源）会被解析到盘符根，导致跳转失败。开发模式仍加载 `next dev` 的 localhost。业务层由主进程 `electron/backend` 直连本地 libSQL 库，经 preload 桥（contextIsolation）暴露 IPC（契约见 `src/lib/contract/`、`src/lib/ipc/`）。

> 打包配置见 `package.json` 的 `build` 字段（图标 `build/icon.ico`，输出目录 `release/`，工作目录 `dist/app`）。

## 部署

**桌面端（主分发形态，也是唯一可运行形态）**：`npm run electron:build` 产出安装包（release/，Windows 为 NSIS，macOS 为 dmg + zip；macOS 可直接用 `npm run mac:build`）。数据、认证、业务全部在主进程本地完成，无外部服务依赖。

**关于静态导出 `out/`**：`npm run build` 产出的静态文件仅供 Electron 经 `app://` 协议加载，**不能单独部署为 Web 应用**——页面没有独立后端，所有业务经 IPC 进入主进程，纯静态服务器上无法登录或操作。

## 文档

- [开发者手册](docs/manuals/DEVELOPER_MANUAL.md)：运行时架构、代码约定、按模块功能手册、上线前检查清单
- [P0 开发计划](docs/plans/P0-DEV-PLAN.md) / [P1 迭代计划](docs/plans/P1_ITERATION_PLAN.md) / [商业化历史规划](docs/plans/COMMERCIALIZATION_IMPLEMENTATION_PLAN.md)
- [Apple HIG UI 重构](docs/plans/apple-hig-ui-refactor.md) / [Electron 静态导出 + IPC 重构](docs/plans/electron-static-export-ipc-refactor.md)
