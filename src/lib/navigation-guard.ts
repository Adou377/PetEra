/**
 * 最小的「离开前守卫」注册表。
 * 未保存保护只在设置页挂载时注册；其他页面里的程序化 router.push 通过
 * guardNavigate 先询问守卫，避免绕过设置页的保存/放弃确认。
 */
type ActiveGuard = {
  isDirty: () => boolean;
  request: (href: string) => void;
};

let activeGuard: ActiveGuard | null = null;

export function setActiveNavigationGuard(guard: ActiveGuard | null): void {
  activeGuard = guard;
}

/** 站内绝对路径才走守卫，外部链接与登录跳转保持原行为 */
export function guardNavigate(href: string, navigate: (href: string) => void): void {
  if (href.startsWith("/") && !href.startsWith("//") && activeGuard?.isDirty()) {
    activeGuard.request(href);
    return;
  }
  navigate(href);
}
