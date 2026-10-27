"use client";

// 经营看板自绘轻量 SVG 图表（设计文档 §3.8 / UI 设计文档 §2.1 暖色实底）
// 颜色用 CSS var（chart-1..5），明暗主题自动适配

export type TrendPoint = { label: string; value: number };
export type MixDatum = { label: string; value: number };

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

const fmt = (v: number) => v.toLocaleString("zh-CN");

// ============ 数字卡 ============

export function StatCard({
  label,
  value,
  unit,
  tone = "default",
  hint,
}: {
  label: string;
  value: string;
  unit?: string;
  tone?: "default" | "success" | "warning" | "danger";
  hint?: string;
}) {
  const toneClass =
    tone === "success"
      ? "text-success"
      : tone === "warning"
        ? "text-warning"
        : tone === "danger"
          ? "text-destructive"
          : "text-foreground";
  return (
    <div className="rounded-[20px] bg-card p-6 shadow-card">
      <div className="text-caption text-muted-foreground">{label}</div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span
          className={`tabular text-display font-semibold leading-none ${toneClass}`}
        >
          {value}
        </span>
        {unit && <span className="text-caption text-muted-foreground">{unit}</span>}
      </div>
      {hint && <div className="mt-1.5 text-caption text-muted-foreground">{hint}</div>}
    </div>
  );
}

// ============ 折线图（渐变面积） ============

export function LineChart({
  data,
  height = 180,
}: {
  data: TrendPoint[];
  height?: number;
}) {
  const W = 560;
  const H = height;
  const PAD = { top: 12, right: 8, bottom: 22, left: 40 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  if (data.length === 0) return <EmptyChart />;

  const values = data.map((d) => d.value);
  const max = Math.max(...values, 1);
  const niceMax = niceCeil(max);
  const min = 0;

  const x = (i: number) =>
    PAD.left + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) =>
    PAD.top + innerH - ((v - min) / (niceMax - min || 1)) * innerH;

  const linePath = data
    .map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L${x(data.length - 1).toFixed(1)},${PAD.top + innerH} L${x(0).toFixed(1)},${PAD.top + innerH} Z`;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full"
      role="img"
      aria-label="营收趋势图"
    >
      <defs>
        <linearGradient id="area-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* 水平参考线 */}
      {[0, 0.5, 1].map((t) => {
        const v = min + (niceMax - min) * t;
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
              x={PAD.left - 6}
              y={yy + 3}
              textAnchor="end"
              className="fill-muted-foreground"
              fontSize={10}
            >
              {Math.round(v)}
            </text>
          </g>
        );
      })}

      {/* 面积 + 折线 */}
      <path d={areaPath} fill="url(#area-grad)" />
      <path
        d={linePath}
        fill="none"
        stroke="var(--chart-1)"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      {/* 数据点 + X 轴标签 */}
      {data.map((d, i) => (
        <g key={i}>
          <circle cx={x(i)} cy={y(d.value)} r={2.5} fill="var(--chart-1)" />
          {i % Math.ceil(data.length / 7) === 0 && (
            <text
              x={x(i)}
              y={H - 6}
              textAnchor="middle"
              className="fill-muted-foreground"
              fontSize={10}
            >
              {d.label}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

// 向上取整到好看的刻度
function niceCeil(v: number): number {
  if (v <= 5) return 5;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const div = v / pow;
  const nice = div <= 1 ? 1 : div <= 2 ? 2 : div <= 5 ? 5 : 10;
  return nice * pow;
}

// ============ 环形图（收入占比） ============

export function DonutChart({ data }: { data: MixDatum[] }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const R = 54;
  const C = 2 * Math.PI * R;
  const cx = 70;
  const cy = 70;

  // 用纯函数式 reduce 计算每段起始角度，避免渲染期间对可变累加器赋值
  const segments = data.reduce(
    (acc, d, i) => {
      const frac = total > 0 ? d.value / total : 0;
      const prev = acc[acc.length - 1];
      const start = prev ? prev.start + prev.frac : 0;
      return [
        ...acc,
        { ...d, color: CHART_COLORS[i % CHART_COLORS.length], start, frac },
      ];
    },
    [] as (MixDatum & { color: string; start: number; frac: number })[]
  );

  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0" role="img" aria-label="收入占比图">
        <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--muted)" strokeWidth={18} />
        {segments.map((s, i) => {
          const dash = s.frac * C;
          const gap = Math.min(2, dash * 0.3);
          return (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={R}
              fill="none"
              stroke={s.color}
              strokeWidth={18}
              strokeDasharray={`${Math.max(0, dash - gap)} ${C - Math.max(0, dash - gap)}`}
              strokeDashoffset={-s.start * C}
              transform={`rotate(-90 ${cx} ${cy})`}
            />
          );
        })}
      </svg>
      {total > 0 ? (
        <div className="flex flex-col gap-2">
          {segments.map((s, i) => (
            <div key={i} className="flex items-center gap-2 text-body">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: s.color }}
              />
              <span className="text-muted-foreground">{s.label}</span>
              <span className="tabular font-medium">
                {fmt(Math.round(s.value))}
                <span className="text-caption text-muted-foreground">元</span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-caption text-muted-foreground">暂无收入数据</div>
      )}
    </div>
  );
}

function EmptyChart() {
  return (
    <div className="flex h-36 items-center justify-center text-caption text-muted-foreground">
      暂无数据
    </div>
  );
}
