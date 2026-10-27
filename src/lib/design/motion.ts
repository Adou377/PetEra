// 弹簧参数常量（UI 设计文档 §4.1）
// Motion (Framer Motion) 统一映射。新版 spring 用 duration + bounce：
//   duration  = 视觉总时长（秒）
//   bounce    = 回弹量（0 无回弹，1 极弹）
// 组件内不散写动画参数

export const springDefault = {
  type: "spring" as const,
  duration: 0.35,
  bounce: 0, // 临界阻尼，无回弹，安静利落
};

export const springSheet = {
  type: "spring" as const,
  duration: 0.35, // 浮层/侧滑面板进出
  bounce: 0,
};

export const springSuccess = {
  type: "spring" as const,
  duration: 0.4,
  bounce: 0.2, // 结算成功"打勾回弹"，仅此一次
};

export const springDrag = {
  type: "spring" as const,
  duration: 0.3,
  bounce: 0.2, // 卡片拖拽/拖笼位，允许轻微过冲
};

export const springRubberBand = {
  type: "spring" as const,
  duration: 0.3,
  bounce: 0.2, // 橡皮筋边界
};

// 路由切换：内容区淡入 + 6px 上浮，侧栏/顶栏不参与
export const pageTransition = {
  type: "spring" as const,
  duration: 0.28,
  bounce: 0,
};

// 主题切换缓动 200-300ms，避免亮度跳变
export const themeTransition = {
  duration: 0.25,
};
