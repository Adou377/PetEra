"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MemberDetail } from "./member-detail-sheet";
import { MemberProfile } from "./member-profile";
import { PetPanel } from "./pet-panel";
import { MemberAssets } from "./member-assets";
import { LogsPanel } from "./logs-panel";

export function MemberTabs({ member }: { member: MemberDetail }) {
  return (
    <Tabs defaultValue="profile" className="p-6">
      <TabsList variant="line" stretch="full">
        <TabsTrigger value="profile">档案</TabsTrigger>
        <TabsTrigger value="pets">宠物</TabsTrigger>
        <TabsTrigger value="assets">资产</TabsTrigger>
        <TabsTrigger value="logs">流水</TabsTrigger>
      </TabsList>

      <TabsContent value="profile" className="mt-4">
        <MemberProfile member={member} />
      </TabsContent>

      <TabsContent value="pets" className="mt-4">
        <PetPanel member={member} />
      </TabsContent>

      <TabsContent value="assets" className="mt-4">
        <MemberAssets member={member} />
      </TabsContent>

      <TabsContent value="logs" className="mt-4">
        <LogsPanel member={member} />
      </TabsContent>
    </Tabs>
  );
}
