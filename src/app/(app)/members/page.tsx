"use client";

import { useEffect } from "react";
import { RotateCcw } from "lucide-react";
import { listMembers } from "./actions";
import { useBackend } from "@/lib/ipc/use-backend";
import { MemberList } from "@/components/members/member-list";
import { MemberDetailSheet } from "@/components/members/member-detail-sheet";
import { NewMemberDialog } from "@/components/members/new-member-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  DataTableBody,
  DataTableShell,
  DataTableState,
  ListPageShell,
} from "@/components/layout/list-page";

export default function MembersPage() {
  const { data: members, loading, error, reload } = useBackend(() => listMembers(), []);

  // 档案编辑 / 资产变动后同步刷新列表（详情抽屉同样监听该事件）
  useEffect(() => {
    const handler = () => void reload();
    window.addEventListener("member-changed", handler);
    return () => window.removeEventListener("member-changed", handler);
  }, [reload]);

  return (
    <ListPageShell>
      {loading && !members ? (
        <DataTableShell>
          <DataTableBody>
            <DataTableState>
              <Skeleton className="h-64 w-full max-w-md" />
            </DataTableState>
          </DataTableBody>
        </DataTableShell>
      ) : error && !members ? (
        <DataTableShell>
          <DataTableBody>
            <DataTableState>
              <p>会员列表加载失败：{error}</p>
              <Button variant="outline" size="sm" onClick={reload}>
                <RotateCcw className="h-4 w-4" />
                重试
              </Button>
            </DataTableState>
          </DataTableBody>
        </DataTableShell>
      ) : (
        <>
          <MemberList initialMembers={members ?? []} />
          <MemberDetailSheet />
          <NewMemberDialog />
        </>
      )}
    </ListPageShell>
  );
}