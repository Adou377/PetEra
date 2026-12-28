// IPC 注册中心：把全部信道挂到 dispatcher（registerChannel + setupIpc）。
// 注意：本模块及其依赖（业务 handler）通过动态 import 加载，确保在 initRuntime 之后执行。
// 单店单老板形态：登录即拥有全部业务功能，不再配置 role / permission。
import { registerChannel, setupIpc } from "../src/ipc";
import { Channel } from "@/lib/ipc/channels";
import * as authService from "./auth-service";
import * as pos from "./pos";
import * as memberLookup from "./member-lookup";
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
import * as finance from "./finance";
import * as marketing from "./marketing";
import * as storage from "./storage";
import * as commission from "./commission";

export function registerAll(): void {
  // ===== 认证（无需登录态） =====
  registerChannel(Channel.authSignIn, authService.signIn, { auth: false });
  registerChannel(Channel.authSignOut, authService.signOut, { auth: false });
  registerChannel(Channel.authGetSession, authService.getSession, { auth: false });
  // 注册制：注册 + 机器初始化状态（免登录）
  registerChannel(Channel.authRegister, authService.register, { auth: false });
  registerChannel(Channel.authCheckInitialized, authService.checkInitialized, { auth: false });
  // 忘记密码：免登录，本地数据目录重置码
  registerChannel(Channel.authRequestPasswordReset, authService.requestPasswordReset, {
    auth: false,
  });
  registerChannel(Channel.authResetPassword, authService.resetPassword, { auth: false });
  registerChannel(Channel.authOpenResetFolder, authService.openResetFolder, { auth: false });

  // ===== 数据存储 =====
  registerChannel(Channel.storageInfo, storage.getInfo);
  registerChannel(Channel.storageBackup, storage.createBackup);
  registerChannel(Channel.storageListBackups, storage.listBackups);
  registerChannel(Channel.storageRestore, storage.restoreBackup);
  registerChannel(Channel.storageOpenDir, storage.openDataDir);
  registerChannel(Channel.storageOpenBackupDir, storage.openBackupDir);
  registerChannel(Channel.storageChooseBackupDir, storage.chooseBackupDir);
  registerChannel(Channel.storageResetBackupDir, storage.resetBackupDir);

  // ===== 收银台 =====
  registerChannel(Channel.posCatalog, pos.getPosCatalog);
  // 销售员列表（员工名册）
  registerChannel(Channel.posStaffList, pos.listPosStaff);
  registerChannel(Channel.posSearchMembers, pos.searchMembers);
  registerChannel(Channel.posGetMember, pos.getPosMemberById);
  registerChannel(Channel.posMemberPackages, pos.getMemberPackages);
  registerChannel(Channel.posMemberBoardings, pos.listMemberCheckedInBoardings);
  registerChannel(Channel.posSettleOrder, pos.settleOrder);
  // 待结算（挂单 / 预约签到统一入口）
  registerChannel(Channel.posListPending, pos.listPendingOrders);
  registerChannel(Channel.posGetPending, pos.getPendingOrder);
  registerChannel(Channel.posPendingCreate, pos.createPendingOrder);
  registerChannel(Channel.posPendingCancel, pos.cancelPendingOrder);

  // ===== 会员 =====
  registerChannel(Channel.memberLookup, memberLookup.searchMemberDirectory);
  registerChannel(Channel.memberLookupByIds, memberLookup.getMemberDirectoryByIds);
  registerChannel(Channel.memberList, members.listMembers);
  registerChannel(Channel.memberDetail, members.getMemberDetail);
  registerChannel(Channel.memberCreate, members.createMember);
  registerChannel(Channel.memberUpdate, members.updateMember);
  registerChannel(Channel.memberCreatePet, members.createPet);
  registerChannel(Channel.memberAddBalance, members.addBalanceAction);
  registerChannel(Channel.memberRefundPreview, members.previewRefundCard);
  registerChannel(Channel.memberRefundCard, members.refundCard);
  // P1-A：疫苗/驱虫记录
  registerChannel(Channel.memberAddVaccine, members.addVaccine);
  registerChannel(Channel.memberUpdateVaccine, members.updateVaccine);
  registerChannel(Channel.memberDeleteVaccine, members.deleteVaccine);
  registerChannel(Channel.memberAddDeworm, members.addDeworm);
  registerChannel(Channel.memberUpdateDeworm, members.updateDeworm);
  registerChannel(Channel.memberDeleteDeworm, members.deleteDeworm);

  // ===== 库存 =====
  registerChannel(Channel.inventoryList, inventory.listProducts);
  registerChannel(Channel.inventoryCategories, inventory.listProductCategories);
  // P0-4：品牌 / 供应商主数据
  registerChannel(Channel.inventoryBrands, inventory.listBrands);
  registerChannel(Channel.inventoryCreateBrand, inventory.createBrand);
  registerChannel(Channel.inventorySuppliers, inventory.listSuppliers);
  registerChannel(Channel.inventoryCreateSupplier, inventory.createSupplier);
  registerChannel(Channel.inventoryCreateCategory, inventory.createProductCategory);
  registerChannel(Channel.inventoryCreateProduct, inventory.createProduct);
  registerChannel(Channel.inventoryStockIn, inventory.recordStockIn);
  registerChannel(Channel.inventoryStockOut, inventory.recordStockOut);
  registerChannel(Channel.inventoryWastage, inventory.recordWastage);
  registerChannel(Channel.inventoryThreshold, inventory.updateStockThreshold);
  registerChannel(Channel.inventoryStatus, inventory.updateProductStatus);
  registerChannel(Channel.inventoryStockLogs, inventory.listStockLogs);
  // P1-B：批次与盘点
  registerChannel(Channel.inventoryListBatches, inventory.listBatches);
  registerChannel(Channel.inventoryCreateStocktake, inventory.createStocktake);
  registerChannel(Channel.inventoryUpdateStocktakeItem, inventory.updateStocktakeItem);
  registerChannel(Channel.inventoryImportStocktakeItems, inventory.importStocktakeItems);
  registerChannel(Channel.inventoryConfirmStocktake, inventory.confirmStocktake);
  registerChannel(Channel.inventoryCancelStocktake, inventory.cancelStocktake);
  registerChannel(Channel.inventoryListStocktakes, inventory.listStocktakes);
  registerChannel(Channel.inventoryStocktakeDetail, inventory.getStocktakeDetail);

  // ===== 服务 =====
  registerChannel(Channel.serviceList, services.listServices);
  registerChannel(Channel.serviceCategories, services.listServiceCategories);
  registerChannel(Channel.serviceCreateCategory, services.createServiceCategory);
  registerChannel(Channel.serviceCreateService, services.createService);
  registerChannel(Channel.serviceUpdateService, services.updateService);
  registerChannel(Channel.serviceUpdateStatus, services.updateServiceStatus);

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
  registerChannel(Channel.orderRefund, orders.refundOrder);
  // 待结算订单取消（PENDING → CANCELLED）
  registerChannel(Channel.orderCancelPending, orders.cancelPendingOrder);
  // 散客订单转会员（新建或关联会员档案）
  registerChannel(Channel.orderConvertToMember, orders.convertOrderToMember);

  // ===== 预约 =====
  registerChannel(Channel.appointmentList, appointments.listAppointments);
  registerChannel(Channel.appointmentFormData, appointments.getAppointmentFormData);
  registerChannel(Channel.appointmentSearchMembers, appointments.searchAppointmentMembers);
  registerChannel(Channel.appointmentCreate, appointments.createAppointment);
  registerChannel(Channel.appointmentCheckIn, appointments.checkInAppointment);
  // 取消=独立 handler（只允许置 CANCELLED），与「更新状态」不是一回事
  registerChannel(Channel.appointmentUpdate, appointments.updateAppointmentStatus);
  registerChannel(Channel.appointmentCancel, appointments.cancelAppointment);

  // ===== 寄养 =====
  registerChannel(Channel.boardingSummary, boarding.getBoardingSummary);
  registerChannel(Channel.boardingCages, boarding.listCages);
  registerChannel(Channel.boardingCreateCage, boarding.createCage);
  registerChannel(Channel.boardingUpdateCage, boarding.updateCage);
  registerChannel(Channel.boardingUpdateCageStatus, boarding.updateCageStatus);
  registerChannel(Channel.boardingCheckInFormData, boarding.getCheckInFormData);
  registerChannel(Channel.boardingSearchMembers, boarding.searchBoardingMembers);
  registerChannel(Channel.boardingCheckIn, boarding.checkInBoarding);
  registerChannel(Channel.boardingList, boarding.listBoardings);
  registerChannel(Channel.boardingCheckOutData, boarding.getCheckOutData);
  registerChannel(Channel.boardingPreviewFee, boarding.previewBoardingFee);
  registerChannel(Channel.boardingRegisterCheckOut, boarding.registerBoardingCheckOut);
  registerChannel(Channel.boardingCalendar, boarding.listWeeklyBoardings);

  // ===== 看板 =====
  registerChannel(Channel.dashboardOverview, dashboard.getDashboardDataAction);
  // P1-F：导出数据（按所选时间范围）
  registerChannel(Channel.dashboardExportGoods, dashboard.getExportGoodsSummaryAction);

  // ===== P1-C：财务 =====
  registerChannel(Channel.financeAddExpense, finance.addExpense);
  registerChannel(Channel.financeListExpenses, finance.listExpenses);
  registerChannel(Channel.financeDeleteExpense, finance.deleteExpense);
  registerChannel(Channel.financeProfitReport, finance.getProfitReport);
  registerChannel(Channel.financeProfitDaily, finance.getProfitDaily);
  registerChannel(Channel.financeExportExpenses, finance.exportExpenses);

  // ===== 员工提成 =====
  registerChannel(Channel.commissionOverview, commission.getCommissionOverview);
  registerChannel(Channel.commissionExportDetails, commission.exportCommissionDetails);
  registerChannel(Channel.commissionPeriods, commission.listCommissionPeriods);
  registerChannel(Channel.commissionGeneratePeriod, commission.generateCommissionPeriod);
  registerChannel(Channel.commissionConfirmPeriod, commission.confirmCommissionPeriod);
  registerChannel(Channel.commissionMarkPaid, commission.markCommissionPeriodPaid);
  registerChannel(Channel.commissionVoidPeriod, commission.voidCommissionPeriod);
  registerChannel(Channel.commissionResetPeriod, commission.resetCommissionPeriod);
  registerChannel(Channel.commissionDeletePeriod, commission.deleteCommissionPeriod);

  // ===== P1-D：营销 =====
  registerChannel(Channel.marketingListTemplates, marketing.listCouponTemplates);
  registerChannel(Channel.marketingCreateTemplate, marketing.createCouponTemplate);
  registerChannel(Channel.marketingToggleTemplate, marketing.toggleCouponTemplate);
  registerChannel(Channel.marketingIssueCoupon, marketing.issueCoupon);
  registerChannel(Channel.marketingClaimCoupon, marketing.claimCoupon);
  registerChannel(Channel.marketingListCoupons, marketing.listCoupons);
  registerChannel(Channel.marketingPreviewCoupon, marketing.previewCoupon);
  // 券作废 / 会员持券（收银台可用券）
  registerChannel(Channel.marketingCancelCoupon, marketing.cancelCoupon);
  registerChannel(Channel.marketingMemberCoupons, marketing.memberCoupons);

  // ===== 系统设置 =====
  registerChannel(Channel.settingsGet, settings.getSettings);
  registerChannel(Channel.settingsUpdateStore, settings.updateStoreInfo);
  registerChannel(Channel.settingsUpdateBilling, settings.updateBillingRules);
  registerChannel(Channel.settingsStaffList, settings.listStaff);
  registerChannel(Channel.settingsStaffCreate, settings.createStaff);
  registerChannel(Channel.settingsStaffUpdate, settings.updateStaff);
  registerChannel(Channel.settingsStaffToggle, settings.toggleStaffActive);
  registerChannel(Channel.settingsStaffResign, settings.resignStaff);
  registerChannel(Channel.settingsStaffReinstate, settings.reinstateStaff);
  registerChannel(Channel.settingsStaffResignPreview, settings.getStaffResignPreview);
  // 会员体系规则（储值即会员）
  registerChannel(Channel.settingsUpdateMemberRules, settings.updateMemberRules);

  // ===== 全局搜索 =====
  registerChannel(Channel.searchGlobal, search.globalSearch);

  // ===== 智能提醒 =====
  registerChannel(Channel.reminderList, reminders.listReminders);
  registerChannel(Channel.reminderMarkDone, reminders.markReminderDone);
  registerChannel(Channel.reminderDismiss, reminders.dismissReminder);
  registerChannel(Channel.reminderScan, reminders.scanNow);

  setupIpc(authService.verifyToken);
}
