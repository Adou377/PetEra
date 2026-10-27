"use client";

import { create } from "zustand";

type MemberDetailState = {
  selectedMemberId: string | null;
  open: boolean;
  openDetail: (memberId: string) => void;
  closeDetail: () => void;
};

export const useMemberDetailStore = create<MemberDetailState>((set) => ({
  selectedMemberId: null,
  open: false,
  openDetail: (memberId) => set({ selectedMemberId: memberId, open: true }),
  closeDetail: () => set({ open: false }),
}));
