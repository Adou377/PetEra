"use client";

// 通用后端数据加载 hook：替代原服务端页面「await action 取数」的客户端等价物。
import { useCallback, useEffect, useRef, useState } from "react";

type BackendState<T> = {
  data: T | undefined;
  loading: boolean;
  error: string | null;
};

export function useBackend<T>(
  loader: () => Promise<T>,
  deps: unknown[] = []
) {
  const [state, setState] = useState<BackendState<T>>({
    data: undefined,
    loading: true,
    error: null,
  });
  // 请求序号：仅采纳最后一次请求的结果，避免快速切换筛选条件时旧响应覆盖新数据
  const seqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await loader();
      if (seq !== seqRef.current) return;
      setState({ data, loading: false, error: null });
    } catch (e) {
      if (seq !== seqRef.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setState({ data: undefined, loading: false, error: msg });
    }
    // 通用 loader hook：依赖由调用方以 deps 参数传入（非字面量是设计意图）
    // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/use-memo
  }, deps);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload };
}