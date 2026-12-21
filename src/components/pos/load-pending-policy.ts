// 载入待结算单的处置策略（纯函数，便于单测）
// 目标：收银台已有内容时不丢单 —— 能挂单就先挂单，确实无法挂单才走覆盖清空。

export type LoadPendingAction =
  // 直接载入（当前清单为空，无可覆盖内容）
  | "LOAD"
  // 覆盖当前清单：二次确认后载入
  | "CONFIRM_OVERWRITE"
  // 先把当前清单挂单，再载入目标单
  | "HOLD_THEN_LOAD";

export type LoadPendingContext = {
  // 已选中会员
  hasMember: boolean;
  // 当前清单行数
  itemCount: number;
  // 当前已载入其它待结算单（该单仍在待结算列表，不可重复挂单）
  pendingLoaded: boolean;
};

export function resolveLoadPendingAction(
  ctx: LoadPendingContext
): LoadPendingAction {
  // 清单为空：直接载入（等价于清空后载入）
  if (ctx.itemCount === 0) return "LOAD";
  // 已选会员且未载入其它待结算单：先挂单当前清单再载入，避免覆盖丢单
  if (ctx.hasMember && !ctx.pendingLoaded) return "HOLD_THEN_LOAD";
  // 其余（未选会员 / 已载入其它待结算单）：沿用覆盖清空逻辑，清单非空时二次确认
  return "CONFIRM_OVERWRITE";
}
