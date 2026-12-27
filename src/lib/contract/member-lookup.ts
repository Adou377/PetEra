// 会员/宠物快速查档契约：全站唯一会员检索的数据形状（渲染进程与主进程共享）
import type { PosMember } from "./pos";

export type MemberLookupItem = PosMember & {
  /** 名下在住寄养数量（对象维度标签，不做待办汇总） */
  checkedInBoardingCount: number;
};

/**
 * 全站会员检索提示的统一文案：只提示「搜索会员 / 宠物」。
 * 姓名 / 宠物名 / 手机号 / 微信号 四字段匹配能力保留在 electron/backend/member-lookup.ts，
 * 不在界面罗列字段（宠物名是高频入口，手机号与微信号检索频率极低）。
 */
export const MEMBER_LOOKUP_HINT = "搜索会员 / 宠物";
