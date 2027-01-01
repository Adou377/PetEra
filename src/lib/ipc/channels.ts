// IPC 信道常量：渲染进程 wrapper 与主进程注册表共用，保持两端一致。
export const Channel = {
  // 认证
  authSignIn: "auth:signIn",
  authSignOut: "auth:signOut",
  authGetSession: "auth:getSession",
  // 注册制：注册（首次注册=老板，后续=店员本地账号） + 机器是否已初始化
  authRegister: "auth:register",
  authCheckInitialized: "auth:checkInitialized",

  // 云端多租户账号体系（P2）
  cloudSendSmsCode: "cloud:sendSmsCode",
  cloudRegister: "cloud:register",
  cloudSignIn: "cloud:signIn",
  cloudSelectStore: "cloud:selectStore",
  cloudGetSession: "cloud:getSession",
  cloudSignOut: "cloud:signOut",
  cloudRequestPasswordReset: "cloud:requestPasswordReset",
  cloudResetPassword: "cloud:resetPassword",
  cloudIssueOfflineCredential: "cloud:issueOfflineCredential",
  cloudVerifyBinding: "cloud:verifyBinding",
  // 本机离线模式一键升级联网版：绑定本机时签发设备凭据；升级时换取 15 分钟短会话
  cloudIssueUpgradeKey: "cloud:issueUpgradeKey",
  cloudExchangeUpgradeKey: "cloud:exchangeUpgradeKey",
  invitationPreview: "invitation:preview",
  invitationSendCode: "invitation:sendCode",
  invitationAccept: "invitation:accept",
  ownerList: "owner:list",
  ownerInvite: "owner:invite",
  ownerInviteList: "owner:listInvitations",
  ownerInviteRevoke: "owner:revokeInvitation",
  ownerRemove: "owner:remove",
  // 系统设置 · 门店与账号 · 审计日志（仅云端模式按当前门店查询）
  auditLogList: "audit:listLogs",
  storeList: "store:list",
  storeCreate: "store:create",
  storeSwitch: "store:switch",
  // 数据合规：租户/个人数据导出与删除（P5-2）
  tenantExportData: "tenant:exportData",
  tenantDeleteData: "tenant:deleteData",
  accountExportData: "account:exportData",
  accountDelete: "account:delete",
  // 单机数据迁移云端：本机导出（桌面专属 IPC）与云端导入（HTTP）
  localImportStatus: "local:importStatus",
  localImportBegin: "local:importBegin",
  localImportChunk: "local:importChunk",
  localImportFinish: "local:importFinish",
  tenantImportPrecheck: "tenant:importPrecheck",
  tenantImportStart: "tenant:importStart",
  tenantImportChunk: "tenant:importChunk",
  tenantImportCommit: "tenant:importCommit",

  // 会员
  memberLookup: "member:lookup",
  memberLookupByIds: "member:lookupByIds",
  memberList: "member:list",
  memberDetail: "member:detail",
  memberCreate: "member:create",
  memberUpdate: "member:update",
  memberAddBalance: "member:addBalance",
  // 退卡（余额退还 + 会员注销）
  memberRefundPreview: "member:refundPreview",
  memberRefundCard: "member:refundCard",
  memberCreatePet: "member:createPet",
  // P1-A：疫苗 / 驱虫记录
  memberAddVaccine: "member:addVaccine",
  memberUpdateVaccine: "member:updateVaccine",
  memberDeleteVaccine: "member:deleteVaccine",
  memberAddDeworm: "member:addDeworm",
  memberUpdateDeworm: "member:updateDeworm",
  memberDeleteDeworm: "member:deleteDeworm",

  // 收银台
  posCatalog: "pos:catalog",
  // 可选销售员（员工名册）
  posStaffList: "pos:staffList",
  posSearchMembers: "pos:searchMembers",
  posGetMember: "pos:getMember",
  posMemberPackages: "pos:memberPackages",
  posMemberBoardings: "pos:memberCheckedInBoardings",
  posSettleOrder: "pos:settleOrder",
  // 待结算（挂单 / 预约签到统一入口）
  posListPending: "pos:listPendingOrders",
  posGetPending: "pos:getPendingOrder",
  posPendingCreate: "pos:pendingCreate",
  posPendingCancel: "pos:pendingCancel",

  // 库存
  inventoryList: "inventory:list",
  inventoryCreateProduct: "inventory:createProduct",
  inventoryUpdateProduct: "inventory:updateProduct",
  inventoryCreateCategory: "inventory:createCategory",
  inventoryStockIn: "inventory:stockIn",
  inventoryStockOut: "inventory:stockOut",
  inventoryWastage: "inventory:wastage",
  inventoryThreshold: "inventory:threshold",
  inventoryStatus: "inventory:status",
  inventoryStockLogs: "inventory:stockLogs",
  inventoryCategories: "inventory:categories",
  // P0-4：品牌 / 供应商主数据
  inventoryBrands: "inventory:brands",
  inventoryCreateBrand: "inventory:createBrand",
  inventorySuppliers: "inventory:suppliers",
  inventoryCreateSupplier: "inventory:createSupplier",
  // P1-B：批次与盘点
  inventoryListBatches: "inventory:listBatches",
  inventoryCreateStocktake: "inventory:createStocktake",
  inventoryUpdateStocktakeItem: "inventory:updateStocktakeItem",
  inventoryImportStocktakeItems: "inventory:importStocktakeItems",
  inventoryConfirmStocktake: "inventory:confirmStocktake",
  inventoryCancelStocktake: "inventory:cancelStocktake",
  inventoryListStocktakes: "inventory:listStocktakes",
  inventoryStocktakeDetail: "inventory:stocktakeDetail",

  // 服务
  serviceList: "service:list",
  serviceCategories: "service:categories",
  serviceCreateCategory: "service:createCategory",
  serviceCreateService: "service:createService",
  serviceUpdateService: "service:updateService",
  serviceUpdateStatus: "service:updateStatus",

  // 套餐
  packageList: "package:list",
  packageCreate: "package:create",
  packageToggleStatus: "package:toggleStatus",
  packageSold: "package:sold",
  packageRedemptions: "package:redemptions",
  packageFormData: "package:formData",

  // 订单
  orderList: "order:list",
  orderDetail: "order:detail",
  orderRefund: "order:refund",
  // 待结算订单取消（PENDING → CANCELLED）
  orderCancelPending: "order:cancelPending",
  // P0-1：电子小票
  orderReceipt: "order:receipt",
  // 散客已结算订单转会员（新建或关联会员档案）
  orderConvertToMember: "order:convertToMember",

  // 预约
  appointmentList: "appointment:list",
  appointmentCreate: "appointment:create",
  appointmentUpdate: "appointment:update",
  appointmentCancel: "appointment:cancel",
  appointmentCheckIn: "appointment:checkIn",
  appointmentFormData: "appointment:formData",
  appointmentSearchMembers: "appointment:searchMembers",

  // 寄养
  boardingList: "boarding:list",
  boardingCalendar: "boarding:calendar",
  boardingCheckIn: "boarding:checkIn",
  boardingSummary: "boarding:summary",
  boardingCages: "boarding:cages",
  boardingCreateCage: "boarding:createCage",
  boardingUpdateCage: "boarding:updateCage",
  boardingUpdateCageStatus: "boarding:updateCageStatus",
  boardingCheckInFormData: "boarding:checkInFormData",
  boardingSearchMembers: "boarding:searchMembers",
  boardingCheckOutData: "boarding:checkOutData",
  boardingPreviewFee: "boarding:previewFee",
  boardingRegisterCheckOut: "boarding:registerCheckOut",

  // 看板
  dashboardOverview: "dashboard:overview",
  // P1-F：导出数据
  dashboardExportGoods: "dashboard:exportGoods",

  // P1-C：支出管理
  financeAddExpense: "finance:addExpense",
  financeListExpenses: "finance:listExpenses",
  financeDeleteExpense: "finance:deleteExpense",
  financeProfitReport: "finance:profitReport",
  financeProfitDaily: "finance:profitDaily",
  financeExportExpenses: "finance:exportExpenses",

  // P1-D：营销（优惠券）
  marketingListTemplates: "marketing:listCouponTemplates",
  marketingCreateTemplate: "marketing:createCouponTemplate",
  marketingToggleTemplate: "marketing:toggleCouponTemplate",
  marketingIssueCoupon: "marketing:issueCoupon",
  marketingClaimCoupon: "marketing:claimCoupon",
  marketingListCoupons: "marketing:listCoupons",
  marketingPreviewCoupon: "marketing:previewCoupon",
  // 券作废 / 会员持券（收银台可用券）
  marketingCancelCoupon: "marketing:cancelCoupon",
  marketingMemberCoupons: "marketing:memberCoupons",

  // 系统设置
  settingsGet: "settings:get",
  settingsUpdateStore: "settings:updateStore",
  settingsUpdateBilling: "settings:updateBilling",
  settingsStaffList: "settings:staffList",
  settingsStaffCreate: "settings:staffCreate",
  settingsStaffUpdate: "settings:staffUpdate",
  settingsStaffToggle: "settings:staffToggle",
  settingsStaffResign: "settings:staffResign",
  settingsStaffReinstate: "settings:staffReinstate",
  settingsStaffResignPreview: "settings:staffResignPreview",
  // 会员体系规则（储值即会员）
  settingsUpdateMemberRules: "settings:updateMemberRules",

  // 全局搜索
  searchGlobal: "search:global",

  // 智能提醒
  reminderList: "reminder:list",
  reminderMarkDone: "reminder:markDone",
  reminderDismiss: "reminder:dismiss",
  reminderScan: "reminder:scan",

  // 员工提成
  commissionOverview: "commission:overview",
  commissionExportDetails: "commission:exportDetails",
  commissionPeriods: "commission:periods",
  commissionGeneratePeriod: "commission:generatePeriod",
  commissionConfirmPeriod: "commission:confirmPeriod",
  commissionMarkPaid: "commission:markPaid",
  commissionVoidPeriod: "commission:voidPeriod",
  commissionResetPeriod: "commission:resetPeriod",
  commissionDeletePeriod: "commission:deletePeriod",

  // 数据存储（本地库信息 / 备份 / 恢复）
  storageInfo: "storage:info",
  storageBackup: "storage:backup",
  storageListBackups: "storage:listBackups",
  storageRestore: "storage:restore",
  storageOpenDir: "storage:openDir",
  storageOpenBackupDir: "storage:openBackupDir",
  storageChooseBackupDir: "storage:chooseBackupDir",
  storageResetBackupDir: "storage:resetBackupDir",
} as const;

export type ChannelName = keyof typeof Channel;