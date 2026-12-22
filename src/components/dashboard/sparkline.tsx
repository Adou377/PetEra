"use client";

// 首屏 KPI 卡的迷你趋势（纯 SVG，自绘）。
// 规则：点数 < 2 时不渲染（单日周期没有趋势可言），不给"零波动"的假象。

export function Sparkline({
  values,
  width = 104,
  height = 30,
  color = "var(--chart-1)",
  labels,
}: {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  /**
   * x 轴标签（与 values 一一对应）。
   *
   * ⚠️ 标签**必须**由本组件渲染，不能在外层用 flex 平铺 ——
   * 外层标签按容器宽度均分，而 SVG 按 viewBox 缩放，两者永远对不齐。
   * 同坐标系渲染是唯一能保证对齐的做法。
   */
  labels?: string[];
}) {
  if (!values || values.length < 2) return null;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((v, i) => [
    (i / (values.length - 1)) * width,
    height - 2 - ((v - min) / range) * (height - 6),
  ]);
  const line = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`)
    .join(" ");
  const area = `${line} L${width},${height} L0,${height} Z`;
  const peakIndex = values.indexOf(max);
  const peak = points[peakIndex];
  const gradientId = `spark-${color.replace(/[^a-z0-9]/gi, "")}-${values.length}`;

  // 有标签时给底部留出标签行的高度
  const labelH = labels && labels.length > 0 ? 12 : 0;
  const totalH = height + labelH;
  const chartH = height;

  // 带标签时**固定尺寸**渲染（不用 w-full 拉伸）：
  // preserveAspectRatio="none" 会把文字一起横向压扁，标签就变形了。
  const sized = labels && labels.length > 0;

  return (
    <svg
      className={sized ? "block" : "block w-full"}
      viewBox={`0 0 ${width} ${totalH}`}
      width={sized ? width : undefined}
      height={sized ? totalH : undefined}
      style={sized ? undefined : { maxWidth: width, height }}
      preserveAspectRatio={sized ? undefined : "none"}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={1.6}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={peak[0].toFixed(1)} cy={peak[1].toFixed(1)} r={2.2} fill={color} />
      {labels &&
        labels.map((label, i) =>
          label ? (
            <text
              key={`${label}-${i}`}
              x={points[i][0].toFixed(1)}
              y={chartH + 9}
              textAnchor={i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"}
              fill="var(--muted-foreground)"
              fontSize={9}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {label}
            </text>
          ) : null
        )}
    </svg>
  );
}
