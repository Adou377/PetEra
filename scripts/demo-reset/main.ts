// 演示数据重置主入口：
//   npx tsx scripts/demo-reset/main.ts
// 1) 清空业务数据（保留登录账号与门店设置）
// 2) 按时间线模拟约两年运营数据（会员 220+ / 订单 / 套餐 / 寄养 / 库存 / 券 / 提成 / 费用）
import { prisma } from "../db-client";
import { clearBusinessData } from "./clear";
import { buildCatalog } from "./catalog";
import { buildMembers, rechargePlan } from "./members";
import {
  createOrder, initCouponTemplates, issueCoupons, monthlyRestock, pickMemberAt, processRecharge, processRefunds,
  randomCart,
} from "./sim";
import {
  boardingsForDay, buildAppointments, buildBoardingPlan, buildCommissionPeriods, finalize,
  monthlyExpenses, processCardRefunds, registerCurrentBoarding, registerUnsettledCheckout,
  runStocktake, settleBoarding, stocktakeDates,
} from "./extras";
import { insertAll } from "./insert";
import { addDays, atHour, chance, datePart, randInt } from "./common";
import { members, monthRevenue } from "./state";

async function main() {
  const now = new Date();
  const start = new Date(2025, 0, 1);
  console.log(`🧹 重置演示数据：${datePart(start)} ~ ${datePart(now)}`);

  console.log("—— 清空业务数据 ——");
  await clearBusinessData(prisma);

  console.log("—— 生成主数据目录 ——");
  buildCatalog(now);

  console.log("—— 生成会员与宠物 ——");
  buildMembers(now, start);
  console.log(`  会员 ${members.length} 名`);

  console.log("—— 生成寄养计划 ——");
  buildBoardingPlan(now, start);

  initCouponTemplates();

  console.log("—— 时间线模拟 ——");
  let orderCount = 0;
  const stocktakeKeys = new Set(stocktakeDates.map((d) => datePart(d)));

  for (let d = new Date(start); d <= now; d = addDays(d, 1)) {
    const key = datePart(d);

    // 1. 充值
    for (const m of members) {
      const events = rechargePlan.get(m.id);
      if (!events) continue;
      for (const ev of events) {
        if (datePart(ev.date) === key) processRecharge(m, ev);
      }
    }

    // 2. 月度补货（每月 3 号；首月 2 号开铺货）
    if (d.getDate() === 3 || (d.getDate() === 2 && d.getTime() < start.getTime() + 3 * 86400000)) {
      monthlyRestock(d);
    }

    // 3. 优惠券发行（每月 15 号）
    if (d.getDate() === 15) issueCoupons(d);

    // 4. 寄养入住 / 离店（入住仅占时段；离店时统一写入 boarding 与结算单）
    const { checkIns, checkOuts } = boardingsForDay(d);
    for (const s of checkIns) {
      if (s.isCurrent) registerCurrentBoarding(s);
    }
    for (const s of checkOuts) {
      if (s.isUnsettled) registerUnsettledCheckout(s, now);
      else settleBoarding(s, d);
    }

    // 5. 日常订单（随月份递增，周末更旺）
    const monthIdx = (d.getFullYear() - start.getFullYear()) * 12 + d.getMonth();
    const weekend = d.getDay() === 0 || d.getDay() === 6 ? 1.5 : 1;
    const expected = (2.2 + monthIdx * 0.09) * weekend;
    const n = Math.round(expected * (0.5 + Math.random()));
    for (let i = 0; i < n; i++) {
      const member = Math.random() < 0.65 ? pickMemberAt(d) : null;
      const { lines, staffId } = randomCart(d, member);
      // 当日内小时单调递增，保证流水时间与生成顺序一致
      const hour = Math.min(20, 9 + Math.floor((i * 11) / Math.max(1, n)));
      createOrder({ date: atHour(d, hour, randInt(0, 59)), member, lines, staffId });
      orderCount++;
    }

    // 6. 挂单（最近 3 天）
    if (now.getTime() - d.getTime() < 3 * 86400000 && chance(0.7)) {
      const member = Math.random() < 0.6 ? pickMemberAt(d) : null;
      const { lines, staffId } = randomCart(d, member);
      createOrder({
        date: atHour(d, randInt(14, 21)),
        member,
        lines: lines.filter((l) => l.kind !== "PACKAGE_REDEMPTION"),
        staffId,
        status: "PENDING",
        couponDisabled: true,
        balanceDisabled: true,
      });
      orderCount++;
    }

    // 7. 取消单
    if (chance(0.02)) {
      const member = Math.random() < 0.5 ? pickMemberAt(d) : null;
      const { lines, staffId } = randomCart(d, member);
      createOrder({
        date: atHour(d, randInt(10, 19)),
        member,
        lines: lines.filter((l) => l.kind !== "PACKAGE_REDEMPTION"),
        staffId,
        status: "CANCELLED",
        couponDisabled: true,
        balanceDisabled: true,
        remark: "客户取消",
      });
      orderCount++;
    }

    // 8. 退款
    processRefunds(d);

    // 9. 月度费用（每月 12 号补记当月固定费用：房租/水电/工资/采购）
    if (d.getDate() === 12) {
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      monthlyExpenses(new Date(d.getFullYear(), d.getMonth(), 1), monthKey);
    }

    // 10. 盘点
    if (stocktakeKeys.has(key)) runStocktake(d, now);
  }

  // 今天的草稿盘点
  runStocktake(now, now);

  console.log("—— 退卡 / 预约 / 提成 ——");
  processCardRefunds(now);
  buildAppointments(now, start);
  buildCommissionPeriods(now);

  console.log("—— 收尾刷新（会员余额 / 套餐状态 / 库存）——");
  finalize(now);

  console.log("—— 落库 ——");
  await insertAll();

  console.log("\n✅ 模拟完成");
  console.log(`   订单总数：约 ${orderCount}`);
  const revKeys = [...monthRevenue.keys()].sort();
  for (const k of revKeys) {
    const v = monthRevenue.get(k)!;
    console.log(`   ${k}  订单 ${String(v.orders).padStart(3)} 笔  营收 ¥${(v.revenue / 100).toFixed(0)}`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
