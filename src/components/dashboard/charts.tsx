"use client";

// 经营看板自绘轻量 SVG 图表（设计文档 §3.8 / UI 设计文档 §2.1 暖色实底）
// 颜色用 CSS var（chart-1..5），明暗主题自动适配

import * as React from "react";

export type TrendPoint = { label: string; value: number };

// SSR 期间没有 layout effect，退回 useEffect 避免 React 告警
const useIsoLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

// 向上取整到好看的刻度
function niceCeil(v: number): number {
  if (v <= 5) return 5;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const div = v / pow;
  const nice = div <= 1 ? 1 : div <= 2 ? 2 : div <= 5 ? 5 : 10;
  return nice * pow;
}

// ============ 柱状趋势图（可切换指标 + 对比期参考线） ============

/**
 * 首屏主趋势图。
 *
 * - 柱：当前所选指标（切换指标是纯前端重绘，不重新查询）
 * - 悬停：显示该点的数值
 *
 * 注：不做"上期同期"叠柱 —— 环比 / 同比的桶与当前周期的桶并不一一对齐
 * （本月 12/1 对上月的 11/1），叠在一起会给出错误的视觉暗示。
 */
export function TrendChart({
  data,
  compare,
  compareFormatValue,
  height = 220,
  formatValue,
  ariaLabel = "趋势图",
  emptyTitle,
  emptyHint,
}: {
  data: TrendPoint[];
  /** 对比周期的曲线（按「第 N 天」位置对齐，不是按日历日期） */
  compare?: { label: string; values: number[] } | null;
  /** 对比曲线的数值格式（与当期不同指标时格式可能不同） */
  compareFormatValue?: (v: number) => string;
  height?: number;
  formatValue?: (v: number) => string;
  ariaLabel?: string;
  /** 空态文案（不同指标空的原因不同） */
  emptyTitle?: string;
  emptyHint?: string;
}) {
  const [wrapEl, setWrapEl] = React.useState<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(0);
  const [hover, setHover] = React.useState<number | null>(null);

  // 用 layout effect 测量宽度：保证首帧就是最终宽度，不会出现"先 320px 再跳变"的闪烁
  useIsoLayoutEffect(() => {
    if (!wrapEl) return;
    const update = () => setWidth(wrapEl.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(wrapEl);
    return () => ro.disconnect();
  }, [wrapEl]);

  if (data.length === 0) return <EmptyChart title={emptyTitle} hint={emptyHint} />;

  const fmt = formatValue ?? ((v: number) => v.toLocaleString("zh-CN"));
  const cmpFmt = compareFormatValue ?? fmt;
  const W = Math.max(width, 320);
  const H = height;
  const PAD = { top: 16, right: 10, bottom: 26, left: 46 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  const values = data.map((d) => d.value);
  // 对比线也参与 Y 轴上界计算：否则对比线会画出画布
  const cmpValues = compare?.values ?? [];
  const maxValue = Math.max(...values, ...cmpValues, 0);
  const niceMax = niceCeil(maxValue === 0 ? 1 : maxValue);
  const n = data.length;
  const gap = n > 40 ? 2 : 4;
  const barW = Math.min(28, Math.max(4, (innerW - gap * (n - 1)) / n));
  const step = (innerW - barW) / Math.max(1, n - 1);
  const x = (i: number) => PAD.left + (n === 1 ? innerW / 2 : i * step);
  const y = (v: number) => PAD.top + innerH - (v / (niceMax || 1)) * innerH;

  const labelEvery = Math.max(1, Math.ceil(n / 8));
  const hovered = hover !== null ? data[hover] : null;
  const hoveredCompare =
    hover !== null && hover < cmpValues.length ? cmpValues[hover] : null;

  return (
    <div ref={setWrapEl} className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        className="block"
        role="img"
        aria-label={ariaLabel}
      >
        {/* 水平参考线 */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const v = niceMax * t;
          const yy = y(v);
          return (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={yy}
                y2={yy}
                stroke="var(--border)"
                strokeWidth={1}
                strokeDasharray={t === 0 ? "0" : "3 4"}
              />
              <text
                x={PAD.left - 8}
                y={yy + 3}
                textAnchor="end"
                className="fill-muted-foreground"
                fontSize={10}
              >
                {v >= 10000 ? `${(v / 10000).toFixed(1)}万` : Math.round(v)}
              </text>
            </g>
          );
        })}

        {/* 柱 */}
        {data.map((d, i) => {
          const top = y(d.value);
          const h = Math.max(2, PAD.top + innerH - top);
          const active = hover === i;
          return (
            <rect
              key={`${d.label}-${i}`}
              x={x(i) - barW / 2}
              y={top}
              width={barW}
              height={h}
              rx={Math.min(3, barW / 3)}
              fill="var(--chart-1)"
              opacity={hover === null ? 0.86 : active ? 1 : 0.42}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover((c) => (c === i ? null : c))}
            />
          );
        })}

        {/* 对比曲线：按位置对齐的上一周期 —— 虚线，不与柱争视觉主次 */}
        {cmpValues.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--chart-3)"
            strokeWidth={1.8}
            strokeDasharray="4 3"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            points={cmpValues
              .map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`)
              .join(" ")}
          />
        )}

        {/* X 轴标签 */}
        {data.map((d, i) =>
          i % labelEvery === 0 ? (
            <text
              key={`x-${i}`}
              x={x(i)}
              y={H - 8}
              textAnchor="middle"
              className="fill-muted-foreground"
              fontSize={10}
            >
              {d.label}
            </text>
          ) : null
        )}
      </svg>

      {/* 图例：对比线的身份必须写出来，否则虚线没人知道是什么 */}
      {cmpValues.length > 1 && compare && (
        <div className="mt-1 flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-chart-1" aria-hidden="true" />
            本期
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-0 w-3.5 border-t-2 border-dashed border-chart-3"
              aria-hidden="true"
            />
            {compare.label}（按第 N 天对齐）
          </span>
        </div>
      )}

      {hovered && hover !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-lg border border-border/60 bg-popover px-2.5 py-1.5 text-[11px] shadow-popover"
          style={{
            left: Math.min(Math.max(x(hover) - 60, 0), Math.max(0, W - 130)),
            top: Math.max(0, y(hovered.value) - 52),
          }}
        >
          <div className="font-medium">{hovered.label}</div>
          <div className="tabular text-muted-foreground">{fmt(hovered.value)}</div>
          {hoveredCompare !== null && compare && (
            <div className="tabular text-muted-foreground">
              {compare.label} {cmpFmt(hoveredCompare)}
            </div>
          )}
        </div>
      )}

      {/*
        读屏可访问的真实数据。
        SVG 里的柱只有像素没有语义 —— 读屏用户拿不到任何数值。
        这里补一张视觉隐藏的数据表（sr-only），内容与柱完全一致。
      */}
      <table className="sr-only">
        <caption>{ariaLabel}（数据表）</caption>
        <thead>
          <tr>
            <th scope="col">时间</th>
            <th scope="col">数值</th>
            {cmpValues.length > 1 && <th scope="col">{compare?.label}</th>}
          </tr>
        </thead>
        <tbody>
          {data.map((d, i) => (
            <tr key={`sr-${d.label}-${i}`}>
              <th scope="row">{d.label}</th>
              <td>{fmt(d.value)}</td>
              {cmpValues.length > 1 && (
                <td>{i < cmpValues.length ? cmpFmt(cmpValues[i]) : "—"}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 图表空态。
 *
 * ⚠️ 空态必须说清「是什么空了」—— 趋势图没数据可能是"这期间没开单"，
 * 收入结构没数据可能是"没成交"，不同的原因要给不同的文案。
 */
function EmptyChart({ title, hint }: { title?: string; hint?: string }) {
  return (
    <div
      role="status"
      className="flex h-36 flex-col items-center justify-center gap-1 text-center"
    >
      <p className="text-caption text-muted-foreground">{title ?? "本区间还没有可绘制的数据"}</p>
      {hint && (
        <p className="max-w-[40ch] text-[11px] leading-relaxed text-muted-foreground/80">
          {hint}
        </p>
      )}
    </div>
  );
}

// ============ 横向条形（收入结构 / 费用结构） ============

export type BarDatum = {
  label: string;
  value: number;
  /** CSS 颜色（chart-* 或语义色） */
  color: string;
  /** 右侧补充说明（占比等） */
  note?: string;
};

/**
 * 横向条形。
 * 调研结论：占比类图表优先用横向条形而不是饼图 —— 8 片以上的饼无法比较大小，
 * 而横向条形能直接读出长度差异。
 */
export function HorizontalBars({
  data,
  formatValue,
  max,
  emptyTitle,
  emptyHint,
}: {
  data: BarDatum[];
  formatValue?: (v: number) => string;
  /** 条长基准（默认取最大值） */
  max?: number;
  /** 空态文案 */
  emptyTitle?: string;
  emptyHint?: string;
}) {
  const fmt = formatValue ?? ((v: number) => v.toLocaleString("zh-CN"));
  const top = max ?? Math.max(...data.map((d) => d.value), 1);
  if (data.length === 0) return <EmptyChart title={emptyTitle} hint={emptyHint} />;
  return (
    // 用列表语义：条形只是视觉，标签与数值是真实文本，读屏能逐条读到
    <ul className="space-y-2.5">
      {data.map((d) => (
        <li key={d.label} className="flex items-center gap-3">
          <span className="w-16 shrink-0 truncate text-body text-muted-foreground">
            {d.label}
          </span>
          <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full transition-[width] duration-500"
              style={{ width: `${Math.max(0, Math.min(100, (d.value / top) * 100)).toFixed(1)}%`, background: d.color }}
              aria-hidden="true"
            />
          </span>
          <span className="tabular w-[104px] shrink-0 text-right text-body">
            <b className="font-medium">{fmt(d.value)}</b>
            {d.note && <span className="ml-1.5 text-caption text-muted-foreground">{d.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ============ 利润瀑布 ============

export type WaterfallDatum = {
  key: string;
  label: string;
  value: number;
  type: "in" | "out" | "total";
};

/**
 * 横向利润瀑布：营业额 → 商品成本 → 毛利 → 期间费用 → 净利。
 * 流出项的条从「上一段的终点」开始画，所以能一眼看出每一段吃掉了多少。
 */
export function WaterfallChart({
  data,
  formatValue,
  formatNote,
  emptyTitle,
  emptyHint,
}: {
  data: WaterfallDatum[];
  formatValue?: (v: number) => string;
  formatNote?: (v: number) => string;
  /** 空态文案 */
  emptyTitle?: string;
  emptyHint?: string;
}) {
  const [wrapEl, setWrapEl] = React.useState<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(0);

  useIsoLayoutEffect(() => {
    if (!wrapEl) return;
    const update = () => setWidth(wrapEl.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(wrapEl);
    return () => ro.disconnect();
  }, [wrapEl]);

  if (data.length === 0) return <EmptyChart title={emptyTitle} hint={emptyHint} />;

  const fmt = formatValue ?? ((v: number) => v.toLocaleString("zh-CN"));
  const fmtNote = formatNote ?? ((v: number) => `${(v * 100).toFixed(1)}%`);
  const W = Math.max(width, 320);
  // 右侧固定留出「金额 + 占营业额比」两行的值列，条形只占中间区 —— 避免文字压在条形上
  const PAD = { top: 4, right: 132, bottom: 4, left: 70 };
  const rowH = 42;
  const H = PAD.top + PAD.bottom + rowH * data.length;
  const innerW = Math.max(40, W - PAD.left - PAD.right);

  // 每段的起止值
  const segments: { lo: number; hi: number }[] = [];
  let cum = 0;
  for (const d of data) {
    if (d.type === "in" || d.type === "total") {
      segments.push({ lo: 0, hi: d.value });
      cum = d.value;
    } else {
      segments.push({ lo: cum - d.value, hi: cum });
      cum = cum - d.value;
    }
  }
  const scaleMax = Math.max(...data.map((d) => d.value), 1);

  return (
    <div ref={setWrapEl} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label="利润瀑布图">
        {data.map((d, i) => {
          const seg = segments[i];
          const y = PAD.top + i * rowH;
          const x1 = PAD.left + (seg.hi / scaleMax) * innerW;
          const x0 = PAD.left + (seg.lo / scaleMax) * innerW;
          const barW = Math.max(2, x1 - x0);
          /**
           * 颜色语义：
           * - 扣减项 = destructive（红）
           * - 净利 = 正数走 success（绿）、负数走 destructive（红）
           * - 其余小计走中性 chart-2
           *
           * ⚠️ 之前净利用 chart-1（橙红），和扣减项的 destructive 是同一色系 ——
           * 一屏红绿里「净利是赚到的钱」却涂成红的，读起来像亏损。
           */
          const isProfit = d.key === "profit";
          const color =
            d.type === "out"
              ? "var(--destructive)"
              : isProfit
                ? d.value >= 0
                  ? "var(--success)"
                  : "var(--destructive)"
                : "var(--chart-2)";
          return (
            <g key={d.key}>
              <text
                x={PAD.left - 10}
                y={y + rowH / 2 - 6}
                textAnchor="end"
                className="fill-muted-foreground"
                fontSize={11}
              >
                {d.label}
              </text>
              {/* 零值不画条：画一条 2px 的假条会让人以为「这里扣掉了一点」 */}
              {d.value !== 0 && (
                <rect
                  x={x0}
                  y={y + 4}
                  width={barW}
                  height={rowH - 16}
                  rx={4}
                  fill={color}
                  opacity={d.type === "total" ? 0.95 : 0.72}
                />
              )}
              <text
                x={W - 8}
                y={y + rowH / 2 - 6}
                textAnchor="end"
                className="fill-foreground"
                fontSize={12}
                fontWeight={600}
              >
                {d.type === "out" ? "−" : ""}
                {fmt(d.value)}
              </text>
              <text
                x={W - 8}
                y={y + rowH / 2 + 8}
                textAnchor="end"
                className="fill-muted-foreground"
                fontSize={10}
              >
                占营业额 {fmtNote(d.value)}
              </text>
            </g>
          );
        })}
        {/* 段间连接线：零值段不连（连了会画出一条横跨整幅图的假线） */}
        {segments.slice(0, -1).map((seg, i) => {
          if (data[i].value === 0) return null;
          const y = PAD.top + (i + 1) * rowH;
          const x = PAD.left + (seg.lo / scaleMax) * innerW;
          return (
            <line
              key={`c-${i}`}
              x1={x}
              x2={x}
              y1={y - rowH + 4 + (rowH - 16)}
              y2={y + 4}
              stroke="var(--border)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          );
        })}
      </svg>

      {/* 读屏可访问的数据表：SVG 里的矩形没有语义，读屏拿不到数值 */}
      <table className="sr-only">
        <caption>利润瀑布（数据表）</caption>
        <thead>
          <tr>
            <th scope="col">项目</th>
            <th scope="col">金额</th>
            <th scope="col">占营业额</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={`sr-${d.key}`}>
              <th scope="row">
                {d.label}
                {d.type === "out" ? "（扣减）" : d.type === "total" ? "（小计）" : ""}
              </th>
              <td>
                {d.type === "out" ? "−" : ""}
                {fmt(d.value)}
              </td>
              <td>{fmtNote(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ============ 迷你柱图（费用率趋势） ============

export function MiniBars({
  data,
  height = 56,
  color = "var(--chart-5)",
  formatValue,
}: {
  data: { label: string; value: number }[];
  height?: number;
  color?: string;
  formatValue?: (v: number) => string;
}) {
  const [wrapEl, setWrapEl] = React.useState<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(0);

  useIsoLayoutEffect(() => {
    if (!wrapEl) return;
    const update = () => setWidth(wrapEl.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(wrapEl);
    return () => ro.disconnect();
  }, [wrapEl]);

  if (data.length === 0) return null;
  const fmt = formatValue ?? ((v: number) => v.toLocaleString("zh-CN"));
  const W = Math.max(width, 240);
  const H = height;
  const gap = 2;
  const barW = Math.max(2, (W - gap * (data.length - 1)) / data.length);
  const max = Math.max(...data.map((d) => d.value), 0.0001);
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));

  return (
    <div ref={setWrapEl} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label="费用率趋势">
        {data.map((d, i) => {
          const h = Math.max(1, (d.value / max) * (H - 14));
          return (
            <g key={`${d.label}-${i}`}>
              <rect
                x={i * (barW + gap)}
                y={H - 14 - h}
                width={barW}
                height={h}
                rx={Math.min(2, barW / 2)}
                fill={color}
                opacity={0.85}
              />
              {i % labelEvery === 0 && (
                <text
                  x={i * (barW + gap) + barW / 2}
                  y={H - 2}
                  textAnchor="middle"
                  className="fill-muted-foreground"
                  fontSize={9}
                >
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="pointer-events-none absolute left-0 top-0 text-[10px] text-muted-foreground">
        峰值 {fmt(max)}
      </div>

      {/* 读屏可访问的数据表 */}
      <table className="sr-only">
        <caption>费用率趋势（数据表）</caption>
        <thead>
          <tr>
            <th scope="col">时间</th>
            <th scope="col">费用率</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d, i) => (
            <tr key={`sr-${d.label}-${i}`}>
              <th scope="row">{d.label}</th>
              <td>{fmt(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
