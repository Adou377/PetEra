import { Suspense } from "react";
import { CommissionPage } from "@/components/commission/commission-page";

export const metadata = {
  title: "员工提成 · 宠纪 PetEra",
};

export default function CommissionPageRoute() {
  // 提成页用 useSearchParams 读取周期参数（看板跳转带周期），
  // 静态导出下需 Suspense 包裹（同 login 页的 LoginForm）。
  return (
    <Suspense>
      <CommissionPage />
    </Suspense>
  );
}
