"use client";

import { useCallback, useState } from "react";
import { Home, CalendarRange, History, Plus, Dog } from "lucide-react";
import { toast } from "sonner";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { ListPageHeader, ListPageShell, ListPageToolbar } from "@/components/layout/list-page";
import { CageBoard, CageManageDialog } from "./cage-board";
import { WeeklyCalendar, WeekPicker, startOfWeek } from "./weekly-calendar";
import { RecordsTab } from "./records-tab";
import { CheckInDialog } from "./check-in-dialog";
import { BoardingDetailSheet } from "./boarding-detail-sheet";
import { CheckOutDialog } from "./check-out-dialog";
import type { CageView } from "@/app/(app)/boarding/actions";

export function BoardingPage() {
  const [tab, setTab] = useState<"board" | "weekly" | "records">("board");
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [checkInPreset, setCheckInPreset] = useState<{
    cageId?: string;
    dailyRateCents?: number;
  } | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [editingCage, setEditingCage] = useState<CageView | null>(null);
  const [detailCage, setDetailCage] = useState<CageView | null>(null);
  const [checkOutBoardingId, setCheckOutBoardingId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ boardingId: string; token: number } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeek(new Date()));

  const handleCardClick = useCallback((cage: CageView) => {
    if (cage.status === "FREE") {
      if (cage.dailyRateCents <= 0) {
        toast.warning("该笼位未设价，请先设置每日价格");
        setEditingCage(cage);
        setManageOpen(true);
        return;
      }
      setCheckInPreset({ cageId: cage.id, dailyRateCents: cage.dailyRateCents });
      setCheckInOpen(true);
    } else if (cage.status === "OCCUPIED" && cage.occupant) {
      setDetailCage(cage);
    } else if (cage.status === "MAINTENANCE") {
      toast.warning("维修中，请先置空闲");
    }
  }, []);

  const handleOpenCreate = useCallback(() => {
    setEditingCage(null);
    setManageOpen(true);
  }, []);

  const handleOpenEdit = useCallback((cage: CageView) => {
    setEditingCage(cage);
    setManageOpen(true);
  }, []);

  const handleViewRecords = useCallback((boardingId: string) => {
    setDetailCage(null);
    setHighlight({ boardingId, token: Date.now() });
    setTab("records");
  }, []);

  const handleCheckOut = useCallback((boardingId: string) => {
    setDetailCage(null);
    setCheckOutBoardingId(boardingId);
  }, []);

  const handleHighlightHandled = useCallback(() => {
    setHighlight(null);
  }, []);

  return (
    <ListPageShell>
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="min-h-0 flex-1">
        <ListPageHeader>
          <ListPageToolbar>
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
                <Button onClick={handleOpenCreate}>
                  <Plus className="h-4 w-4" />
                  新增笼位
                </Button>
                <Button onClick={() => { setCheckInPreset(null); setCheckInOpen(true); }}>
                  <Dog className="h-4 w-4" />
                  入住登记
                </Button>
              </div>
            )}

            {tab === "weekly" && (
              <div className="ml-auto">
                <WeekPicker weekStart={weekStart} onWeekStartChange={setWeekStart} />
              </div>
            )}
          </ListPageToolbar>
        </ListPageHeader>

        <TabsContent value="board" className="mt-4 min-h-0 flex-1 overflow-y-auto">
          <CageBoard
            refreshKey={refreshKey}
            onCreateCage={handleOpenCreate}
            onEditCage={handleOpenEdit}
            onCardClick={handleCardClick}
          />
        </TabsContent>
        <TabsContent value="weekly" className="mt-4 min-h-0 flex-1 overflow-y-auto">
          <WeeklyCalendar weekStart={weekStart} />
        </TabsContent>
        <TabsContent value="records" className="mt-4 flex min-h-0 flex-1 flex-col">
          <RecordsTab
            highlight={highlight}
            onHighlightHandled={handleHighlightHandled}
          />
        </TabsContent>
      </Tabs>

      <CheckInDialog
        open={checkInOpen}
        onOpenChange={setCheckInOpen}
        preset={checkInPreset}
        onCreated={() => {
          setCheckInOpen(false);
          setCheckInPreset(null);
          setRefreshKey((k) => k + 1);
        }}
      />
      <CageManageDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        cage={editingCage}
        onCreated={() => {
          setManageOpen(false);
          setEditingCage(null);
          setRefreshKey((k) => k + 1);
        }}
      />
      <BoardingDetailSheet
        cage={detailCage}
        open={detailCage !== null}
        onOpenChange={(v) => {
          if (!v) setDetailCage(null);
        }}
        onCheckOut={handleCheckOut}
        onViewRecords={handleViewRecords}
        onStale={() => setRefreshKey((k) => k + 1)}
      />
      {checkOutBoardingId && (
        <CheckOutDialog
          boarding={{ id: checkOutBoardingId }}
          open={!!checkOutBoardingId}
          onOpenChange={(v) => {
            if (!v) setCheckOutBoardingId(null);
          }}
          onDone={() => {
            setCheckOutBoardingId(null);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}
    </ListPageShell>
  );
}
