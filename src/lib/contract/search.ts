// 全局搜索模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type SearchHit = {
  id: string;
  label: string;
  sublabel: string;
  href: string;
};

// 会员检索已由 member-lookup 契约统一承载，此处仅保留订单/商品检索
export type SearchResults = {
  orders: SearchHit[];
  products: SearchHit[];
};