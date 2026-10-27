// 全局搜索模块契约：渲染进程 wrapper 与主进程 handler 共享的纯类型（仅类型，编译期擦除）

export type SearchHit = {
  id: string;
  label: string;
  sublabel: string;
  href: string;
};

export type SearchResults = {
  members: SearchHit[];
  orders: SearchHit[];
  products: SearchHit[];
};