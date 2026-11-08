"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search, User, Receipt, Package } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { globalSearch } from "@/app/(app)/search/actions";
import type { SearchResults } from "@/app/(app)/search/actions";
import { guardNavigate } from "@/lib/navigation-guard";
import { cn } from "@/lib/utils";

type Category = "members" | "orders" | "products";

type FlatItem = {
  category: Category;
  id: string;
  label: string;
  sublabel: string;
  href: string;
};

const CATEGORY_META: { key: Category; label: string; icon: typeof User }[] = [
  { key: "members", label: "会员", icon: User },
  { key: "orders", label: "订单", icon: Receipt },
  { key: "products", label: "商品", icon: Package },
];

export function SearchPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  // ⌘K / Ctrl+K 全局唤起（在事件回调中调用，非 effect 同步 setState）
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal={false}>
      {/* 搜索面板需要贴边布局：间距/内边距要作用在 dialog-body 上，className 只作用于外层弹窗 */}
      <DialogContent
        showCloseButton={false}
        bodyClassName="gap-0 p-0"
        className="top-[12vh] max-h-[70vh] -translate-y-0 overflow-hidden sm:max-w-xl"
      >
        {open && <SearchBody onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SearchBody({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ q: string; data: SearchResults } | null>(null);
  const [active, setActive] = useState(0);
  const [, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = query.trim();
  const hasQuery = trimmed.length > 0;
  // 仅展示与当前关键词匹配的结果，避免防抖期间显示旧数据
  const current = results && results.q === trimmed ? results.data : null;

  // 挂载时聚焦输入框（仅操作 DOM，不调用 setState）
  useEffect(() => {
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  // 防抖搜索（setState 均在异步回调中执行）
  useEffect(() => {
    if (!trimmed) return;
    const t = setTimeout(() => {
      startTransition(async () => {
        const r = await globalSearch(trimmed);
        setResults({ q: trimmed, data: r });
        setActive(0);
      });
    }, 220);
    return () => clearTimeout(t);
  }, [trimmed]);

  const flat = useMemo<FlatItem[]>(() => {
    if (!current) return [];
    const out: FlatItem[] = [];
    (["members", "orders", "products"] as Category[]).forEach((cat) => {
      current[cat].forEach((h) =>
        out.push({ category: cat, id: h.id, label: h.label, sublabel: h.sublabel, href: h.href })
      );
    });
    return out;
  }, [current]);

  const total = flat.length;

  const select = (item: FlatItem | undefined) => {
    if (!item) return;
    onClose();
    // 设置页有未保存修改时，程序化跳转同样先走保存/放弃确认
    guardNavigate(item.href, (href) => router.push(href));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (total === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % total);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + total) % total);
    } else if (e.key === "Enter") {
      e.preventDefault();
      select(flat[active]);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2 border-b border-border/60 px-4">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="搜索会员 / 订单 / 商品"
          className="h-12 w-full bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
        />
        <kbd className="shrink-0 rounded border border-border bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
          Esc
        </kbd>
      </div>

      <div className="max-h-[55vh] overflow-y-auto p-2">
        {!hasQuery ? (
          <div className="px-3 py-10 text-center text-caption text-muted-foreground">
            输入关键词搜索会员、订单、商品
            <br />
            <span className="text-muted-foreground/70">
              姓名 / 手机号 / 微信 · 订单号 · 商品名 / 条码
            </span>
          </div>
        ) : !current ? (
          <div className="px-3 py-10 text-center text-caption text-muted-foreground">
            搜索中…
          </div>
        ) : total === 0 ? (
          <div className="px-3 py-10 text-center text-caption text-muted-foreground">
            没有匹配的结果
          </div>
        ) : (
          CATEGORY_META.map(({ key, label, icon: Icon }) => {
            const items = flat.filter((f) => f.category === key);
            if (items.length === 0) return null;
            return (
              <div key={key} className="mb-1">
                <div className="flex items-center gap-1.5 px-3 py-1.5 text-label text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </div>
                {items.map((item) => {
                  const idx = flat.indexOf(item);
                  const isActive = idx === active;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActive(idx)}
                      onClick={() => select(item)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors",
                        isActive ? "bg-primary/10" : "hover:bg-secondary/60"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-body font-medium text-foreground">
                          {item.label}
                        </div>
                        <div className="truncate text-caption text-muted-foreground">
                          {item.sublabel}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })
        )}
      </div>
    </>
  );
}
