"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { FolderPlus, Plus, Pencil, ToggleLeft, ToggleRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  DataTableBody,
  DataTableShell,
  DataTableState,
  ListPageHeader,
  ListPageShell,
  ListPageToolbar,
} from "@/components/layout/list-page";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  listServices,
  listServiceCategories,
  createServiceCategory,
  updateServiceStatus,
} from "@/app/(app)/services/actions";
import type { ServiceView } from "@/app/(app)/services/actions";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { ServiceDialog } from "./service-dialog";

export function ServicesPage() {
  const [data, setData] = useState<ServiceView[] | null>(null);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [category, setCategory] = useState<string>("ALL");
  const [newOpen, setNewOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceView | null>(null);
  const [, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const [svcs, cats] = await Promise.all([listServices(), listServiceCategories()]);
      setData(svcs);
      setCategories(cats.map((c) => ({ id: c.id, name: c.name })));
    });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggle = (id: string, status: "ON_SALE" | "OFF_SALE") => {
    startTransition(async () => {
      const r = await updateServiceStatus(id, status);
      if (r.ok) {
        toast.success(status === "ON_SALE" ? "服务已上架" : "服务已下架");
        load();
      } else {
        toast.error(r.error);
      }
    });
  };

  const list = data ?? [];
  const filtered =
    category === "ALL" ? list : list.filter((s) => s.categoryId === category);

  return (
    <ListPageShell>
      <Tabs
        value={category}
        onValueChange={(v) => setCategory(v)}
        className="flex min-h-0 flex-1 flex-col gap-4"
      >
        <ListPageHeader>
          <ListPageToolbar>
            <TabsList>
              <TabsTrigger value="ALL">全部</TabsTrigger>
              {categories.map((c) => (
                <TabsTrigger key={c.id} value={c.id}>
                  {c.name}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setCategoryOpen(true)}>
                <FolderPlus className="h-4 w-4" />
                新建分类
              </Button>
              <Button size="sm" onClick={() => setNewOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                新建服务
              </Button>
            </div>
          </ListPageToolbar>
        </ListPageHeader>

        <TabsContent value={category} className="flex min-h-0 flex-1 flex-col">
          {data === null ? (
            <DataTableShell>
              <DataTableBody>
                <DataTableState>加载中…</DataTableState>
              </DataTableBody>
            </DataTableShell>
          ) : filtered.length === 0 ? (
            <DataTableShell>
              <DataTableBody>
                <DataTableState>
                  <div className="mb-1 text-4xl">✂️</div>
                  <p>
                    {category === "ALL" ? "还没有服务项目，去创建第一个吧" : "该分类下暂无服务"}
                  </p>
                  <Button size="sm" className="mt-2" onClick={() => setNewOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    新建服务
                  </Button>
                </DataTableState>
              </DataTableBody>
            </DataTableShell>
          ) : (
            <DataTableShell>
              <DataTableBody>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-border/60">
                      <Th>服务</Th>
                      <Th>分类</Th>
                      <Th className="text-right">标准价</Th>
                      <Th className="text-right">建议时长</Th>
                      <Th>提成</Th>
                      <Th>状态</Th>
                      <Th className="text-right">操作</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((s) => (
                      <tr
                        key={s.id}
                        className={cn(
                          "border-b border-border/40 last:border-0 hover:bg-secondary/40",
                          s.status === "OFF_SALE" && "opacity-60"
                        )}
                      >
                        <Td className="font-medium">{s.name}</Td>
                        <Td>
                          <span className="rounded-md bg-secondary px-1.5 py-0.5 text-caption text-muted-foreground">
                            {s.categoryName}
                          </span>
                        </Td>
                        <Td className="tabular text-right font-medium">
                          ¥{s.standardPrice.toFixed(2)}
                        </Td>
                        <Td className="tabular text-right text-caption text-muted-foreground">
                          {s.durationMin ? `${s.durationMin} 分钟` : "—"}
                        </Td>
                        <Td className="text-caption">
                          {s.commissionType === "FIXED"
                            ? `固定 ¥${s.commissionFixed?.toFixed(2)}`
                            : `按 ${s.commissionRate}%`}
                        </Td>
                        <Td>
                          <Badge
                            className={cn(
                              "rounded-md",
                              s.status === "ON_SALE"
                                ? "bg-success/10 text-success"
                                : "bg-secondary text-muted-foreground"
                            )}
                          >
                            {s.status === "ON_SALE" ? "上架" : "下架"}
                          </Badge>
                        </Td>
                        <Td>
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => setEditing(s)}
                              title="编辑"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() =>
                                handleToggle(s.id, s.status === "ON_SALE" ? "OFF_SALE" : "ON_SALE")
                              }
                              title={s.status === "ON_SALE" ? "下架" : "上架"}
                            >
                              {s.status === "ON_SALE" ? (
                                <ToggleRight className="h-3.5 w-3.5 text-success" />
                              ) : (
                                <ToggleLeft className="h-3.5 w-3.5 text-muted-foreground" />
                              )}
                            </Button>
                          </div>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DataTableBody>
            </DataTableShell>
          )}
        </TabsContent>
      </Tabs>

      <ServiceDialog
        open={newOpen || editing !== null}
        service={editing}
        categories={categories}
        onOpenChange={(v) => {
          if (!v) {
            setNewOpen(false);
            setEditing(null);
          }
        }}
        onSaved={() => {
          setNewOpen(false);
          setEditing(null);
          load();
        }}
      />

      <PromptDialog
        open={categoryOpen}
        onOpenChange={setCategoryOpen}
        title="新建服务分类"
        description="分类用于在服务列表页快速筛选服务项目"
        label="分类名称"
        placeholder="如：洗护美容"
        onSubmit={async (name) => {
          const r = await createServiceCategory({ name });
          if (r.ok) {
            toast.success("分类已创建");
            load();
          }
          return r;
        }}
      />
    </ListPageShell>
  );
}

function Th({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <th className={cn("px-4 py-2.5 text-label font-medium text-muted-foreground", className)}>
      {children}
    </th>
  );
}

function Td({ children, className }: { children?: React.ReactNode; className?: string }) {
  return <td className={cn("px-4 py-3 text-body", className)}>{children}</td>;
}
