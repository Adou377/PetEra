// IPC 信道常量：渲染进程 wrapper 与主进程注册表共用，保持两端一致。
export const Channel = {
  // 认证
  authSignIn: "auth:signIn",
  authSignOut: "auth:signOut",
  authGetSession: "auth:getSession",
  // 注册制：注册（首次注册=老板，后续=店员本地账号） + 机器是否已初始化
  authRegister: "auth:register",
  authCheckInitialized: "auth:checkInitialized",

  // 会员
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
  posConfig: "pos:config",
  // P0-3：收银台可选销售员
  posStaffList: "pos:staffList",
  posSearchMembers: "pos:searchMembers",
  posMemberPackages: "pos:memberPackages",
  posSettleOrder: "pos:settleOrder",
  posListPending: "pos:listPendingOrders",
  posGetPending: "pos:getPendingOrder",
  posSettlePending: "pos:settlePendingOrder",
  posHoldCreate: "pos:holdCreate",
  posHoldList: "pos:holdList",
  posHoldGet: "pos:holdGet",
  posHoldCancel: "pos:holdCancel",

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
  // P0-1：电子小票
  orderReceipt: "order:receipt",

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
  boardingCheckOut: "boarding:checkOut",
  boardingSummary: "boarding:summary",
  boardingCages: "boarding:cages",
  boardingCreateCage: "boarding:createCage",
  boardingUpdateCageStatus: "boarding:updateCageStatus",
  boardingCheckInFormData: "boarding:checkInFormData",
  boardingSearchMembers: "boarding:searchMembers",
  boardingCheckOutData: "boarding:checkOutData",
  boardingPreviewFee: "boarding:previewFee",

  // 看板
  dashboardOverview: "dashboard:overview",
  // P1-F：经营周报 / 导出数据
  dashboardWeeklyReport: "dashboard:weeklyReport",
  dashboardExportGoods: "dashboard:exportGoods",

  // P1-C：财务
  financeAddExpense: "finance:addExpense",
  financeListExpenses: "finance:listExpenses",
  financeDeleteExpense: "finance:deleteExpense",
  financeProfitReport: "finance:profitReport",
  financeProfitDaily: "finance:profitDaily",

  // P1-D：营销（优惠券）
  marketingListTemplates: "marketing:listCouponTemplates",
  marketingCreateTemplate: "marketing:createCouponTemplate",
  marketingToggleTemplate: "marketing:toggleCouponTemplate",
  marketingIssueCoupon: "marketing:issueCoupon",
  marketingClaimCoupon: "marketing:claimCoupon",
  marketingListCoupons: "marketing:listCoupons",
  marketingPreviewCoupon: "marketing:previewCoupon",

  // 系统设置
  settingsGet: "settings:get",
  settingsUpdateStore: "settings:updateStore",
  settingsUpdateBilling: "settings:updateBilling",
  settingsStaffList: "settings:staffList",
  settingsStaffCreate: "settings:staffCreate",
  settingsStaffToggle: "settings:staffToggle",
  settingsUpdatePrefs: "settings:updatePrefs",
  // 会员体系规则（储值即会员）
  settingsUpdateMemberRules: "settings:updateMemberRules",
  // P1-E：员工细粒度权限 + 审计日志
  settingsStaffPermissionsGet: "settings:staffPermissionsGet",
  settingsStaffPermissionsSet: "settings:staffPermissionsSet",
  auditLogList: "auditLog:list",

  // 全局搜索
  searchGlobal: "search:global",

  // 智能提醒
  reminderList: "reminder:list",
  reminderMarkDone: "reminder:markDone",
  reminderDismiss: "reminder:dismiss",
  reminderScan: "reminder:scan",

  // 交班/日结（P0-T3）
  shiftCurrent: "shift:current",
  shiftOpen: "shift:open",
  shiftClose: "shift:close",
  shiftList: "shift:list",
  shiftGet: "shift:get",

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