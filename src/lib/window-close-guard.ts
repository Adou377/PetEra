/**
 * 「关闭应用前」的守卫注册表。
 *
 * 主进程拦截窗口关闭后，通过 win:close-requested 询问渲染进程；
 * 由常驻的 WindowCloseProvider 消费该请求：
 *   - 当前页面注册了守卫且存在未保存修改 → 交由守卫弹应用内确认框；
 *   - 否则 → 直接回传 win:confirm-close 放行关闭。
 *
 * 与 navigation-guard 同构：守卫只在设置页挂载期间注册，离开设置页自动注销。
 */
type ActiveCloseGuard = {
  /** 当前是否有未保存修改 */
  isDirty: () => boolean;
  /** 请求守卫弹出应用内确认框 */
  request: () => void;
};

let activeGuard: ActiveCloseGuard | null = null;

export function setActiveCloseGuard(guard: ActiveCloseGuard | null): void {
  activeGuard = guard;
}

/**
 * 尝试把关闭请求交给页面守卫处理。
 * @returns true 表示已由守卫接管（等待用户在应用内确认），false 表示无需确认
 */
export function requestWindowClose(): boolean {
  if (activeGuard?.isDirty()) {
    activeGuard.request();
    return true;
  }
  return false;
}
