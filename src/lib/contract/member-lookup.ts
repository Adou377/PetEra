// 会员/宠物快速查档契约：全站唯一会员检索的数据形状（渲染进程与主进程共享）
import type { PosMember } from "./pos";

export type MemberLookupItem = PosMember & {
  /** 名下在住寄养数量（对象维度标签，不做待办汇总） */
  checkedInBoardingCount: number;
};

/** 全站会员检索提示的统一字段顺序：姓名 → 宠物名 → 手机号 → 微信号 */
export const MEMBER_LOOKUP_HINT = "姓名 · 宠物名 · 手机号 · 微信号";
