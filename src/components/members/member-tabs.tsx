"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MemberDetail } from "./member-detail-sheet";
import { MemberProfile } from "./member-profile";
import { PetPanel } from "./pet-panel";
import { MemberAssets } from "./member-assets";
import { LogsPanel } from "./logs-panel";

export function MemberTabs({ member }: { member: MemberDetail }) {
  return (
    <Tabs defaultValue="profile" className="min-h-0 flex-1 p-6">
      {/* 复用全局 Tabs 的默认胶囊样式（滑动指示器 + 过渡），并补充数量徽标 */}
      <TabsList variant="default" stretch="full" className="mb-1">
        <TabsTrigger value="profile">档案</TabsTrigger>
        <TabsTrigger value="pets">
          宠物
          <CountPill>{member.pets.length}</CountPill>
        </TabsTrigger>
        <TabsTrigger value="assets">资产</TabsTrigger>
        <TabsTrigger value="logs">
          流水
          <CountPill>{member.balanceLogs.length}</CountPill>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="profile" className="mt-5">
        <MemberProfile member={member} />
      </TabsContent>

      <TabsContent value="pets" className="mt-5">
        <PetPanel member={member} />
      </TabsContent>

      <TabsContent value="assets" className="mt-5">
        <MemberAssets member={member} />
      </TabsContent>

      <TabsContent value="logs" className="mt-5 flex min-h-0 flex-1 flex-col">
        <LogsPanel member={member} />
      </TabsContent>
    </Tabs>
  );
}

function CountPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="tabular rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
      {children}
    </span>
  );
}
