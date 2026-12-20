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
  // loader / deps 用 ref 保存：reload 保持引用稳定，避免把调用方传入的非字面量
  // 数组直接作为 useCallback 依赖（长度变化会触发 React 警告 / 陈旧闭包）。
  const loaderRef = useRef(loader);
  const prevDepsRef = useRef<unknown[] | null>(null);

  // 在 effect 中同步 loader（禁止渲染期写 ref）
  useEffect(() => {
    loaderRef.current = loader;
  }, [loader]);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await loaderRef.current();
      if (seq !== seqRef.current) return;
      setState({ data, loading: false, error: null });
    } catch (e) {
      if (seq !== seqRef.current) return;
      const msg = e instanceof Error ? e.message : String(e);
      setState({ data: undefined, loading: false, error: msg });
    }
  }, []);

  useEffect(() => {
    const prev = prevDepsRef.current;
    const changed =
      !prev ||
      prev.length !== deps.length ||
      deps.some((dep, i) => !Object.is(dep, prev[i]));
    if (!changed) return;
    prevDepsRef.current = [...deps];
    reload();
  }, [deps, reload]);

  return { ...state, reload };
}