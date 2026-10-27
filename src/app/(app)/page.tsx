"use client";

// 根路由：静态导出下服务端 redirect 不可用，改为客户端跳转
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function HomePage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/pos");
  }, [router]);
  return null;
}