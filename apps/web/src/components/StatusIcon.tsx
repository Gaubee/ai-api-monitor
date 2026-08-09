// StatusIcon — 卡片标题行的状态指示器。
// 有 agent logo 时，用 logo 替代默认 check/cross 图标，外面套状态色圆圈。
// hover tooltip 显示 agent 全名（label）+ baseUrl（description）。
// 无 logo 时回退到 Carbon 的 CheckmarkFilled / Warning 图标，同样有 tooltip。
//
// 正交意图：单一职责——根据 ok 状态 + agentId + baseUrl 渲染状态图标。

import { useState } from "react";
import { Tooltip } from "@carbon/react";
import { CheckmarkFilled as UpIcon, Warning as DownIcon } from "@carbon/icons-react";
import { getAgentMeta } from "../lib/agents.ts";

interface StatusIconProps {
  ok: boolean;
  agentId?: string;
  baseUrl: string;
  size?: number;
}

export function StatusIcon({ ok, agentId, baseUrl, size = 32 }: StatusIconProps) {
  const meta = getAgentMeta(agentId);
  const [open, setOpen] = useState(false);

  const label = meta?.name ?? "Manual";
  // Carbon Tooltip 只渲染 label（忽略 description），用 \n 拼接 baseUrl。
  // CSS white-space: pre-line 处理换行。
  const tooltipText = `${label}\n${baseUrl || "—"}`;

  // 有 logo：logo 嵌入状态色圆圈
  if (meta?.logo) {
    return (
      <Tooltip
        align="bottom"
        label={tooltipText}
        className="status-icon-tooltip"
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
      >
        <button
          type="button"
          className={`status-icon ${ok ? "status-icon--ok" : "status-icon--fail"}`}
          style={{ width: size, height: size }}
          aria-label={`${label} ${ok ? "healthy" : "down"}`}
        >
          <img className="status-icon__logo" src={meta.logo} alt="" aria-hidden="true" />
        </button>
      </Tooltip>
    );
  }

  // 无 logo：原 Carbon 图标 + tooltip
  return (
    <Tooltip
      align="bottom"
      label={tooltipText}
      className="status-icon-tooltip"
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
    >
      {ok ? (
        <UpIcon size={size} className="target-card__icon--up" />
      ) : (
        <DownIcon size={size} className="target-card__icon--down" />
      )}
    </Tooltip>
  );
}
