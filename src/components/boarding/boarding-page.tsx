"use client";

import { useState } from "react";
import { Home, CalendarRange, History, Plus, Dog } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { CageBoard, CageManageDialog } from "./cage-board";
import { WeeklyCalendar } from "./weekly-calendar";
import { RecordsTab } from "./records-tab";
import { CheckInDialog } from "./check-in-dialog";

export function BoardingPage() {
  const [tab, setTab] = useState<"board" | "weekly" | "records">("board");
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <div className="space-y-6">
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList stretch="responsive">
            <TabsTrigger value="board">
              <Home className="h-3.5 w-3.5" />
              笼位看板
            </TabsTrigger>
            <TabsTrigger value="weekly">
              <CalendarRange className="h-3.5 w-3.5" />
              周占用
            </TabsTrigger>
            <TabsTrigger value="records">
              <History className="h-3.5 w-3.5" />
              寄养记录
            </TabsTrigger>
          </TabsList>

          {tab === "board" && (
            <div className="flex items-center justify-end gap-2">
              <Button onClick={() => setManageOpen(true)}>
                <Plus className="h-4 w-4" />
                新增笼位
              </Button>
              <Button onClick={() => setCheckInOpen(true)}>
                <Dog className="h-4 w-4" />
                入住登记
              </Button>
            </div>
          )}
        </div>

        <TabsContent value="board" className="mt-4">
          <CageBoard refreshKey={refreshKey} onCreateCage={() => setManageOpen(true)} />
        </TabsContent>
        <TabsContent value="weekly" className="mt-4">
          <WeeklyCalendar />
        </TabsContent>
        <TabsContent value="records" className="mt-4">
          <RecordsTab />
        </TabsContent>
      </Tabs>

      <CheckInDialog
        open={checkInOpen}
        onOpenChange={setCheckInOpen}
        onCreated={() => {
          setCheckInOpen(false);
          setRefreshKey((k) => k + 1);
        }}
      />
      <CageManageDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        onCreated={() => {
          setManageOpen(false);
          setRefreshKey((k) => k + 1);
        }}
      />
    </div>
  );
}
