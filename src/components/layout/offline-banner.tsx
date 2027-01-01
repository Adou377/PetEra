"use client";

import { useOffline } from "@/providers/offline-provider";

/** 联网模式断网提示横幅（FR-08） */
export function OfflineBanner() {
  const { isOffline, message } = useOffline();
  if (!isOffline) return null;
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center justify-center gap-2 border-b border-warning/40 bg-warning/15 px-4 py-2 text-caption font-medium text-foreground transition-opacity duration-200"
    >
      <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-warning" />
      {message}
    </div>
  );
}
