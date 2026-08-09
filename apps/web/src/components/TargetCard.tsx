// TargetCard — 单个 endpoint 的健康状态卡片。
// 正交意图：
//   1. 标题行：状态图标 + provider 名 + source tag + 操作按钮
//   2. 元数据行：model + 延迟 + 最后探测时间
//   3. 状态条：60 桶健康历史
//   4. 统计行：total / streak / on ok / on fail
//   5. 详情 Modal 触发

import { useState, useEffect } from "react";
import { IconButton, Loading, Tile } from "@carbon/react";
import {
  PauseOutline as PauseIcon,
  PlayOutline as PlayIcon,
  Renew as ProbeIcon,
  Document as DetailIcon,
} from "@carbon/icons-react";
import type { TargetStatus, ProbeDetail, Sample, ConfigChange } from "@api-monitor/shared";
import { useLatest } from "../lib/ws.ts";
import { api } from "../lib/api.ts";
import { StatusBar } from "./StatusBar.tsx";
import { ProbeDetailModal } from "./ProbeDetailModal.tsx";
import { StatusIcon } from "./StatusIcon.tsx";
import { AgentBadge } from "./AgentBadge.tsx";
import { fmtLatency, fmtAgo } from "../lib/utils.ts";

interface TargetCardProps {
  status: TargetStatus;
  history: Sample[];
  configChanges: ConfigChange[];
  period: string;
}

export function TargetCard({ status, history, configChanges, period }: TargetCardProps) {
  const latest = useLatest(status.target.id);
  const [probing, setProbing] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [probeDetail, setProbeDetail] = useState<ProbeDetail | null>(null);
  const [pulse, setPulse] = useState(false);

  const t = status.target;
  const isOk = status.probed && status.lastOk;
  const isPaused = t.paused;

  useEffect(() => {
    if (latest && latest.at > 0) {
      setPulse(true);
      const timer = setTimeout(() => setPulse(false), 600);
      return () => clearTimeout(timer);
    }
  }, [latest?.at]);

  useEffect(() => {
    if (!probing) return;
    if (latest && latest.at > Date.now() - 5000) {
      setProbing(false);
    }
  }, [probing, latest]);

  async function handleProbe() {
    setProbing(true);
    try {
      await api.probe(t.id);
    } catch {
      setProbing(false);
    }
  }

  async function handleShowDetail() {
    try {
      const detail = await api.lastProbe(t.id);
      setProbeDetail(detail);
      setDetailOpen(true);
    } catch {
      /* ignore */
    }
  }

  async function handleTogglePause() {
    await api.togglePause(t.id);
  }

  return (
    <Tile className={pulse ? "probe-pulse" : ""}>
      {/* ── 标题行：状态图标（Agent logo 融入）+ provider + 操作按钮 ── */}
      <div className="target-card__header">
        <div className="target-card__title">
          <StatusIcon ok={isOk} agentId={t.agentId} baseUrl={t.baseUrl} />
          <span className="cds--type-productive-heading-03 target-card__name">
            {t.providerName}
          </span>
          <AgentBadge agentId={t.agentId} />
        </div>
        <div className="target-card__actions">
          <IconButton
            label={isPaused ? "Resume" : "Pause"}
            onClick={handleTogglePause}
            kind="ghost"
            size="sm"
            align="right"
          >
            {isPaused ? <PlayIcon size={20} /> : <PauseIcon size={20} />}
          </IconButton>
          <IconButton
            label="Probe now"
            onClick={handleProbe}
            kind="ghost"
            size="sm"
            align="right"
            disabled={probing}
          >
            {probing ? <Loading small /> : <ProbeIcon size={20} />}
          </IconButton>
          <IconButton
            label="Probe detail"
            onClick={handleShowDetail}
            kind="ghost"
            size="sm"
            align="right"
          >
            <DetailIcon size={20} />
          </IconButton>
        </div>
      </div>

      {/* ── Model + 延迟 + 时间 ── */}
      <div className="target-card__meta">
        <span className="cds--type-body-compact-02 target-card__model">{t.model}</span>
        {status.lastLatencyMs >= 0 && (
          <span
            className={`cds--type-label-01 ${isOk ? "target-card__latency--ok" : "target-card__latency"}`}
          >
            {fmtLatency(status.lastLatencyMs)}
          </span>
        )}
        {status.probed && (
          <span className="cds--type-label-01 target-card__ago">{fmtAgo(status.lastAtMs)}</span>
        )}
      </div>

      {/* ── 状态条 ── */}
      <div className="target-card__bar">
        <StatusBar samples={history} configChanges={configChanges} period={period} />
      </div>

      {/* ── 统计行 ── */}
      <div className="target-card__stats">
        <Stat label="total" value={status.probeCount} />
        <Stat label="streak" value={status.consecutiveFailures} />
        <Stat label="on ok" value={`${t.onSuccessSec}s`} />
        <Stat label="on fail" value={`${t.onFailSec}s`} />
      </div>

      <ProbeDetailModal
        open={detailOpen}
        detail={probeDetail}
        title={t.providerName}
        subtitle={t.model}
        onClose={() => setDetailOpen(false)}
      />
    </Tile>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="target-card__stat">
      <div className="cds--type-label-01 target-card__stat-label">{label}</div>
      <div className="cds--type-productive-heading-01">{value}</div>
    </div>
  );
}
