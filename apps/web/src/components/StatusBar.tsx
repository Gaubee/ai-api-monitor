// StatusBar — 60 桶健康状态条，按 severity 着色。
// 用原生 div bars 替代 Carbon Charts，获得完全可控的 tooltip 定位 + hover outline。
// 正交意图：
//   1. 桶化采样数据 → 60 根 bar（severity 0..5）
//   2. severity → 颜色映射
//   3. hover：outline 高亮 bar + tooltip 显示 bucket.label

import { useMemo, useState, useEffect, useRef } from "react";
import type { Sample, PeriodKey, Bucket, ConfigChange } from "@api-monitor/shared";
import { bucketizeAt, windowMsFor, BUCKET_COUNT } from "@api-monitor/shared";

// severity → color（与历史版本一致）
const SEVERITY_COLORS: Record<number, string> = {
  0: "#8d8d8d", // no data — faint grey
  1: "#42be65", // all ok — green
  2: "#24a148", // ok-ish — brighter green
  3: "#f1c21b", // slow — amber
  4: "#fa4d56", // error-ish — orange-red
  5: "#da1e28", // down — red
};

interface StatusBarProps {
  samples: Sample[];
  configChanges: ConfigChange[];
  period: string;
  now?: number;
}

export function StatusBar({ samples, configChanges, period, now }: StatusBarProps) {
  // 定时 tick 驱动 chart 实时滑动：即使没有新探测，时间也在推进，
  // 老桶滚出窗口左边，新空桶出现在右边。窗口越短刷新越快。
  // 每个卡片加随机初始延迟，错开刷新时机，避免所有 chart 同步刷新。
  const [tick, setTick] = useState(0);
  const winMs = windowMsFor(period as PeriodKey, 0, 0);
  const refreshMs = Math.max(5_000, Math.floor(winMs / BUCKET_COUNT));
  const offsetRef = useRef(Math.floor(Math.random() * refreshMs));
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    const timeout = setTimeout(() => {
      setTick((t) => t + 1);
      interval = setInterval(() => setTick((t) => t + 1), refreshMs);
    }, offsetRef.current);
    return () => {
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
    };
  }, [refreshMs]);

  const buckets = useMemo(() => {
    void tick; // 依赖 tick 触发重算
    const effectiveNow = now ?? Math.max(Date.now(), ...samples.map((s) => s.t));
    return bucketizeAt(samples, winMs, effectiveNow, configChanges);
  }, [samples, winMs, now, tick, configChanges]);

  const [hovered, setHovered] = useState<number | null>(null);

  return (
    <div className="status-bar">
      <div className="status-bar__track">
        {buckets.map((b, i) => (
          <Bar
            key={i}
            bucket={b}
            index={i}
            hovered={hovered === i}
            onEnter={() => setHovered(i)}
            onLeave={() => setHovered((cur) => (cur === i ? null : cur))}
          />
        ))}
      </div>

      {hovered !== null && buckets[hovered] && (
        <Tooltip bucket={buckets[hovered]} index={hovered} total={buckets.length} />
      )}
    </div>
  );
}

// ── 单根 bar（探测数据向上长 + configChange 蓝色向下长）──
function Bar({
  bucket: b,
  index,
  hovered,
  onEnter,
  onLeave,
}: {
  bucket: Bucket;
  index: number;
  hovered: boolean;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const color = SEVERITY_COLORS[b.severity] ?? SEVERITY_COLORS[0];
  // no data（severity 0）显示极矮条占位，其余按 severity 比例填充
  const heightPct = b.severity === 0 ? 8 : (b.severity / 5) * 100;
  const hasConfigChange = b.configChanges.length > 0;

  return (
    <div
      className={`status-bar__bar-slot ${hovered ? "status-bar__bar-slot--hover" : ""}`}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      data-index={index}
    >
      {/* 探测数据（向上长） */}
      <div
        className="status-bar__bar"
        style={{ backgroundColor: color, height: `${heightPct}%` }}
      />
      {/* configChange 标记（蓝色，向下长，固定短高度） */}
      {hasConfigChange && (
        <div
          className="status-bar__bar status-bar__bar--config"
          title={`${b.configChanges.length} config change(s)`}
        />
      )}
    </div>
  );
}

// ── tooltip：定位在 track 上方，绝不侵入 stats 区域 ──
function Tooltip({ bucket, index, total }: { bucket: Bucket; index: number; total: number }) {
  // 计算水平位置：bar 在 track 中的比例位置
  const leftPct = ((index + 0.5) / total) * 100;
  // bucket.label 格式："5m ago · 3 ok · 1 fail · 240ms" 或空（no data）
  const lines = bucket.label ? bucket.label.split(" · ") : ["no data"];
  // configChange 次数（有才显示）
  if (bucket.configChanges.length > 0) {
    lines.push(
      `${bucket.configChanges.length} config change${bucket.configChanges.length > 1 ? "s" : ""}`,
    );
  }

  return (
    <div className="status-bar__tooltip" style={{ left: `${leftPct}%` }}>
      {lines.map((line, i) => (
        <div key={i} className="status-bar__tooltip-line">
          {line}
        </div>
      ))}
    </div>
  );
}
