"use client";

import { getPosCatalog } from "./actions";
import { useBackend } from "@/lib/ipc/use-backend";
import { PosPage } from "@/components/pos/pos-page";
import { Skeleton } from "@/components/ui/skeleton";

export default function Page() {
  const { data: catalog, loading, error } = useBackend(getPosCatalog, []);

  if (loading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-[480px] w-full" />
      </div>
    );
  }
  if (error || !catalog) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-body text-muted-foreground">
        <p>目录加载失败</p>
        <p className="text-caption">{error}</p>
      </div>
    );
  }

  return (
    <div className="h-full">
      <PosPage catalog={catalog} />
    </div>
  );
}