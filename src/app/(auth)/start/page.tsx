import { Suspense } from "react";
import { EntryPicker } from "@/components/auth/entry-picker";
import { BrandIcon } from "@/components/brand/brand-icon";
import { Toaster } from "@/components/ui/sonner";

export const metadata = {
  title: "选择使用模式 · 宠纪 PetEra",
};

export default function StartPage() {
  return (
    <>
      <main className="flex min-h-[calc(100vh_-_var(--titlebar-h,0px))] items-start justify-center bg-background px-4 pt-[max(2rem,12vh)] pb-8">
        <div className="w-full max-w-sm rounded-[20px] bg-card p-8 shadow-[var(--shadow-card)] ring-1 ring-foreground/5">
          <div className="mb-8 text-center">
            <BrandIcon className="mx-auto mb-4 h-14 w-14 select-none" />
            <h1 className="text-title font-semibold">宠纪 PetEra</h1>
            <p className="mt-1.5 text-caption text-primary-ink">宠爱有纪，经营有据</p>
          </div>
          <Suspense>
            <EntryPicker />
          </Suspense>
        </div>
      </main>
      <Toaster richColors position="top-center" />
    </>
  );
}
