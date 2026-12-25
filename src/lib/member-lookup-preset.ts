"use client";

// 查档面板行内动作 → 目标业务页的会员预选暂存（一次性消费，10s 失效）。
// 原生 query 参数无法携带完整会员对象，这里用一次性暂存避免重复查询。
export type LookupPresetAction = "boarding_checkin" | "new_appointment";

export type LookupPreset = {
  action: LookupPresetAction;
  memberId: string;
  memberName: string;
  at: number;
};

let preset: LookupPreset | null = null;

export function stageLookupPreset(
  action: LookupPresetAction,
  member: { id: string; name: string }
): void {
  preset = { action, memberId: member.id, memberName: member.name, at: Date.now() };
}

export function consumeLookupPreset(action: LookupPresetAction): LookupPreset | null {
  if (!preset || preset.action !== action || Date.now() - preset.at > 10_000) {
    preset = null;
    return null;
  }
  const out = preset;
  preset = null;
  return out;
}
