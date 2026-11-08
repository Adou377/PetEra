// IPC 注册中心：把全部信道挂到 dispatcher（registerChannel + setupIpc）。
// 注意：本模块及其依赖（业务 handler）通过动态 import 加载，确保在 initRuntime 之后执行。
import { registerChannel, setupIpc } from "../src/ipc";
import { Channel } from "@/lib/ipc/channels";
import * as authService from "./auth-service";
import * as pos from "./pos";
import * as members from "./members";
import * as inventory from "./inventory";
import * as services from "./services";
import * as packages from "./packages";
import * as orders from "./orders";
import * as appointments from "./appointments";
import * as boarding from "./boarding";
import * as dashboard from "./dashboard";
import * as settings from "./settings";
import * as search from "./search";
import * as reminders from "./reminders";
import * as shift from "./shift";
import * as finance from "./finance";
import * as marketing from "./marketing";
import * as storage from "./storage";

export function registerAll(): void {
  // ===== 认证（无需登录态） =====
  registerChannel(Channel.authSignIn, authService.signIn, { auth: false });
  registerChannel(Channel.authSignOut, authService.signOut, { auth: false });
  registerChannel(Channel.authGetSession, authService.getSession, { auth: false });
  // 注册制：注册 + 机器初始化状态（免登录）
  registerChannel(Channel.authRegister, authService.register, { auth: false });
  registerChannel(Channel.authCheckInitialized, authService.checkInitialized, { auth: false });

  // ===== 数据存储（仅老板） =====
  registerChannel(Channel.storageInfo, storage.getInfo, { role: "BOSS" });
  registerChannel(Channel.storageBackup, storage.createBackup, { role: "BOSS" });
  registerChannel(Channel.storageListBackups, storage.listBackups, { role: "BOSS" });
  registerChannel(Channel.storageRestore, storage.restoreBackup, { role: "BOSS" });
  registerChannel(Channel.storageOpenDir, storage.openDataDir, { role: "BOSS" });
  registerChannel(Channel.storageOpenBackupDir, storage.openBackupDir, { role: "BOSS" });
  registerChannel(Channel.storageChooseBackupDir, storage.chooseBackupDir, { role: "BOSS" });
  registerChannel(Channel.storageResetBackupDir, storage.resetBackupDir, { role: "BOSS" });

  // ===== 收银台 =====
  registerChannel(Channel.posCatalog, pos.getPosCatalog);
  registerChannel(Channel.posConfig, pos.getPosConfig);
  // P0-3：销售员列表（所有登录员工可读）
  registerChannel(Channel.posStaffList, pos.listPosStaff);
  registerChannel(Channel.posSearchMembers, pos.searchMembers);
  registerChannel(Channel.posMemberPackages, pos.getMemberPackages);
  registerChannel(Channel.posSettleOrder, pos.settleOrder);
  registerChannel(Channel.posListPending, pos.listPendingOrders);
  registerChannel(Channel.posGetPending, pos.getPendingOrder);
  registerChannel(Channel.posSettlePending, pos.settlePendingOrder);
  registerChannel(Channel.posHoldCreate, pos.createHoldOrder);
  registerChannel(Channel.posHoldList, pos.listHoldOrders);
  registerChannel(Channel.posHoldGet, pos.getHoldOrder);
  registerChannel(Channel.posHoldCancel, pos.cancelHoldOrder);

  // ===== 会员 =====
  registerChannel(Channel.memberList, members.listMembers);
  registerChannel(Channel.memberDetail, members.getMemberDetail);
  registerChannel(Channel.memberCreate, members.createMember);
  registerChannel(Channel.memberUpdate, members.updateMember);
  registerChannel(Channel.memberCreatePet, members.createPet);
  // P1-E：储值 = 权限点 member.balance（BOSS 恒通过）
  registerChannel(Channel.memberAddBalance, members.addBalanceAction, { permission: "member.balance" });
  // 退卡 = 权限点 member.balance（与储值同属会员资产操作）
  registerChannel(Channel.memberRefundPreview, members.previewRefundCard, { permission: "member.balance" });
  registerChannel(Channel.memberRefundCard, members.refundCard, { permission: "member.balance" });
  // P1-A：疫苗/驱虫记录（所有登录员工可维护）
  registerChannel(Channel.memberAddVaccine, members.addVaccine);
  registerChannel(Channel.memberUpdateVaccine, members.updateVaccine);
  registerChannel(Channel.memberDeleteVaccine, members.deleteVaccine);
  registerChannel(Channel.memberAddDeworm, members.addDeworm);
  registerChannel(Channel.memberUpdateDeworm, members.updateDeworm);
  registerChannel(Channel.memberDeleteDeworm, members.deleteDeworm);

  // ===== 库存（P1-E：inventory.manage / inventory.stocktake） =====
  registerChannel(Channel.inventoryList, inventory.listProducts, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryCategories, inventory.listProductCategories, { permission: "inventory.manage" });
  // P0-4：品牌 / 供应商主数据
  registerChannel(Channel.inventoryBrands, inventory.listBrands, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryCreateBrand, inventory.createBrand, { permission: "inventory.manage" });
  registerChannel(Channel.inventorySuppliers, inventory.listSuppliers, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryCreateSupplier, inventory.createSupplier, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryCreateCategory, inventory.createProductCategory, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryCreateProduct, inventory.createProduct, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryStockIn, inventory.recordStockIn, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryStockOut, inventory.recordStockOut, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryWastage, inventory.recordWastage, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryThreshold, inventory.updateStockThreshold, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryStatus, inventory.updateProductStatus, { permission: "inventory.manage" });
  registerChannel(Channel.inventoryStockLogs, inventory.listStockLogs, { permission: "inventory.manage" });
  // P1-B：批次与盘点（stocktake 权限点）
  registerChannel(Channel.inventoryListBatches, inventory.listBatches, { permission: "inventory.stocktake" });
  registerChannel(Channel.inventoryCreateStocktake, inventory.createStocktake, { permission: "inventory.stocktake" });
  registerChannel(Channel.inventoryUpdateStocktakeItem, inventory.updateStocktakeItem, { permission: "inventory.stocktake" });
  registerChannel(Channel.inventoryImportStocktakeItems, inventory.importStocktakeItems, { permission: "inventory.stocktake" });
  registerChannel(Channel.inventoryConfirmStocktake, inventory.confirmStocktake, { permission: "inventory.stocktake" });
  registerChannel(Channel.inventoryCancelStocktake, inventory.cancelStocktake, { permission: "inventory.stocktake" });
  registerChannel(Channel.inventoryListStocktakes, inventory.listStocktakes, { permission: "inventory.stocktake" });
  registerChannel(Channel.inventoryStocktakeDetail, inventory.getStocktakeDetail, { permission: "inventory.stocktake" });

  // ===== 服务（仅老板） =====
  registerChannel(Channel.serviceList, services.listServices, { role: "BOSS" });
  registerChannel(Channel.serviceCategories, services.listServiceCategories, { role: "BOSS" });
  registerChannel(Channel.serviceCreateCategory, services.createServiceCategory, { role: "BOSS" });
  registerChannel(Channel.serviceCreateService, services.createService, { role: "BOSS" });
  registerChannel(Channel.serviceUpdateService, services.updateService, { role: "BOSS" });
  registerChannel(Channel.serviceUpdateStatus, services.updateServiceStatus, { role: "BOSS" });

  // ===== 套餐 =====
  registerChannel(Channel.packageList, packages.listPackageTypes);
  registerChannel(Channel.packageCreate, packages.createPackageType);
  registerChannel(Channel.packageToggleStatus, packages.togglePackageStatus);
  registerChannel(Channel.packageSold, packages.listSoldPackages);
  registerChannel(Channel.packageRedemptions, packages.listRedemptions);
  registerChannel(Channel.packageFormData, packages.getPackageFormData);

  // ===== 订单 =====
  registerChannel(Channel.orderList, orders.listOrders);
  registerChannel(Channel.orderDetail, orders.getOrderDetail);
  // P0-1：电子小票
  registerChannel(Channel.orderReceipt, orders.getOrderReceipt);
  // P1-E：退款 = 权限点 order.refund（BOSS 恒通过）
  registerChannel(Channel.orderRefund, orders.refundOrder, { permission: "order.refund" });

  // ===== 预约 =====
  registerChannel(Channel.appointmentList, appointments.listAppointments);
  registerChannel(Channel.appointmentFormData, appointments.getAppointmentFormData);
  registerChannel(Channel.appointmentSearchMembers, appointments.searchAppointmentMembers);
  registerChannel(Channel.appointmentCreate, appointments.createAppointment);
  registerChannel(Channel.appointmentCheckIn, appointments.checkInAppointment);
  // 取消=状态置 CANCELLED，与更新共用同一 handler
  registerChannel(Channel.appointmentUpdate, appointments.updateAppointmentStatus);
  registerChannel(Channel.appointmentCancel, appointments.updateAppointmentStatus);

  // ===== 寄养 =====
  registerChannel(Channel.boardingSummary, boarding.getBoardingSummary);
  registerChannel(Channel.boardingCages, boarding.listCages);
  registerChannel(Channel.boardingCreateCage, boarding.createCage);
  registerChannel(Channel.boardingUpdateCageStatus, boarding.updateCageStatus);
  registerChannel(Channel.boardingCheckInFormData, boarding.getCheckInFormData);
  registerChannel(Channel.boardingSearchMembers, boarding.searchBoardingMembers);
  registerChannel(Channel.boardingCheckIn, boarding.checkInBoarding);
  registerChannel(Channel.boardingList, boarding.listBoardings);
  registerChannel(Channel.boardingCheckOutData, boarding.getCheckOutData);
  registerChannel(Channel.boardingPreviewFee, boarding.previewBoardingFee);
  registerChannel(Channel.boardingCheckOut, boarding.checkOutBoarding);
  registerChannel(Channel.boardingCalendar, boarding.listWeeklyBoardings);

  // ===== 看板（仅老板） =====
  registerChannel(Channel.dashboardOverview, dashboard.getDashboardDataAction, { role: "BOSS" });
  // P1-F：经营周报 / 导出数据
  registerChannel(Channel.dashboardWeeklyReport, dashboard.getWeeklyReportAction, { role: "BOSS" });
  registerChannel(Channel.dashboardExportGoods, dashboard.getExportGoodsSummaryAction, { role: "BOSS" });

  // ===== P1-C：财务（finance.expense / finance.report） =====
  registerChannel(Channel.financeAddExpense, finance.addExpense, { permission: "finance.expense" });
  registerChannel(Channel.financeListExpenses, finance.listExpenses, { permission: "finance.expense" });
  registerChannel(Channel.financeDeleteExpense, finance.deleteExpense, { permission: "finance.expense" });
  registerChannel(Channel.financeProfitReport, finance.getProfitReport, { permission: "finance.report" });
  registerChannel(Channel.financeProfitDaily, finance.getProfitDaily, { permission: "finance.report" });

  // ===== P1-D：营销（marketing.coupon，仅老板默认） =====
  registerChannel(Channel.marketingListTemplates, marketing.listCouponTemplates, { permission: "marketing.coupon" });
  registerChannel(Channel.marketingCreateTemplate, marketing.createCouponTemplate, { permission: "marketing.coupon" });
  registerChannel(Channel.marketingToggleTemplate, marketing.toggleCouponTemplate, { permission: "marketing.coupon" });
  registerChannel(Channel.marketingIssueCoupon, marketing.issueCoupon, { permission: "marketing.coupon" });
  registerChannel(Channel.marketingClaimCoupon, marketing.claimCoupon);
  registerChannel(Channel.marketingListCoupons, marketing.listCoupons, { permission: "marketing.coupon" });
  registerChannel(Channel.marketingPreviewCoupon, marketing.previewCoupon);

  // ===== 系统设置（settings.manage，仅老板默认） =====
  registerChannel(Channel.settingsGet, settings.getSettings, { permission: "settings.manage" });
  registerChannel(Channel.settingsUpdateStore, settings.updateStoreInfo, { permission: "settings.manage" });
  registerChannel(Channel.settingsUpdateBilling, settings.updateBillingRules, { permission: "settings.manage" });
  registerChannel(Channel.settingsStaffList, settings.listStaff, { permission: "settings.manage" });
  registerChannel(Channel.settingsStaffCreate, settings.createStaff, { permission: "settings.manage" });
  registerChannel(Channel.settingsStaffToggle, settings.toggleStaffActive, { permission: "settings.manage" });
  registerChannel(Channel.settingsUpdatePrefs, settings.updatePrefs, { permission: "settings.manage" });
  // 会员体系规则（储值即会员）
  registerChannel(Channel.settingsUpdateMemberRules, settings.updateMemberRules, { permission: "settings.manage" });
  // P1-E：员工细粒度权限读写 + 审计日志查询
  registerChannel(Channel.settingsStaffPermissionsGet, settings.getStaffPermissions, { permission: "settings.manage" });
  registerChannel(Channel.settingsStaffPermissionsSet, settings.setStaffPermissions, { permission: "settings.manage" });
  registerChannel(Channel.auditLogList, settings.listAuditLogs, { permission: "settings.manage" });

  // ===== 全局搜索 =====
  registerChannel(Channel.searchGlobal, search.globalSearch);

  // ===== 智能提醒（列表/处理默认登录可用，手动扫描仅老板） =====
  registerChannel(Channel.reminderList, reminders.listReminders);
  registerChannel(Channel.reminderMarkDone, reminders.markReminderDone);
  registerChannel(Channel.reminderDismiss, reminders.dismissReminder);
  registerChannel(Channel.reminderScan, reminders.scanNow, { role: "BOSS" });

  // ===== 交班/日结（所有登录员工，handler 内按角色限定数据范围） =====
  registerChannel(Channel.shiftCurrent, shift.currentShift);
  registerChannel(Channel.shiftOpen, shift.openShift);
  registerChannel(Channel.shiftClose, shift.closeShift);
  registerChannel(Channel.shiftList, shift.listShifts);
  registerChannel(Channel.shiftGet, shift.getShift);

  setupIpc(authService.verifyToken);
}