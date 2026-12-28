import "server-only";

import { prisma } from "@/lib/prisma";
import { generateNo } from "@/lib/ledger";

// 预约签到转化（设计文档 §3.6）
// - 服务预约：签到 → 自动生成待结算的服务订单（PENDING），关联到预约，可在收银台继续结算
// - 寄养预约：签到 → 状态 CHECKED_IN（第四阶段激活入住流程）
export async function checkInAppointmentLogic(
  appointmentId: string
): Promise<{ ok: true; orderId?: string } | { ok: false; error: string }> {
  return await prisma.$transaction(async (tx) => {
    const appt = await tx.appointment.findUnique({ where: { id: appointmentId } });
    if (!appt) return { ok: false, error: "预约不存在" };
    if (
      appt.status === "CHECKED_IN" ||
      appt.status === "COMPLETED" ||
      appt.status === "CANCELLED"
    ) {
      return { ok: false, error: "该预约已结束" };
    }

    if (appt.kind === "SERVICE") {
      const service = appt.serviceId
        ? await tx.service.findUnique({ where: { id: appt.serviceId } })
        : null;
      if (!service) return { ok: false, error: "预约关联的服务已下架或不存在" };

      const order = await tx.order.create({
        data: {
          orderNo: generateNo("ORD"),
          memberId: appt.memberId ?? undefined,
          // 预约指定的员工即待结算单的销售 / 服务人员
          staffId: appt.staffId ?? null,
          status: "PENDING",
          totalAmount: service.standardPrice,
          discountAmount: 0,
          actualAmount: service.standardPrice,
          balanceAmount: 0,
          remark: `预约签到${appt.note ? ` · ${appt.note}` : ""}`,
          items: {
            create: [
              {
                kind: "SERVICE",
                serviceId: service.id,
                quantity: 1,
                unitPrice: service.standardPrice,
                subtotal: service.standardPrice,
              },
            ],
          },
        },
      });

      await tx.appointment.update({
        where: { id: appointmentId },
        data: { status: "CHECKED_IN", orderId: order.id },
      });
      return { ok: true, orderId: order.id };
    }

    // 寄养签到：仅置 CHECKED_IN（语义 =「已到店，待办理入住」）。
    //
    // 真正的入住在寄养管理里办 —— 入住需要选笼位与费率，签到时这些信息还不存在，
    // 所以这里不建寄养单、不占笼位、不计押金与寄养天数。
    // 入住登记时在「关联预约」里选中本预约即可绑定（预约随即置 COMPLETED）。
    //
    // ⚠️ 因此签到后必须给出下一步引导：否则预约停在 CHECKED_IN 看起来像已完成，
    // 实际却什么都没发生 —— 宠物住进来了，系统里查无此单。
    await tx.appointment.update({
      where: { id: appointmentId },
      data: { status: "CHECKED_IN" },
    });
    return { ok: true, nextStep: "boarding_checkin" as const };
  });
}
