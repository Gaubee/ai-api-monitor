// WallPage — 主视图：TargetCard 网格。
// 时间窗口（period）已收敛到 Header 的 Select，见 __root.tsx。
// 正交意图：TargetCard 响应式网格（sm=1 / md=2 / lg=4 列）

import { useSyncExternalStore } from "react";
import { Grid, Column } from "@carbon/react";
import { useWall } from "../lib/ws.ts";
import { TargetCard } from "../components/TargetCard.tsx";
import { getPeriod, subscribePeriod } from "../lib/period.ts";

export function WallPage() {
  const wall = useWall();
  const period = useSyncExternalStore(subscribePeriod, getPeriod, getPeriod);

  const enabled = wall.statuses.filter((s) => s.target.enabled);

  if (enabled.length === 0) {
    return (
      <Grid>
        <Column lg={{ span: 8, offset: 4 }} md={4} sm={4}>
          <p
            className="cds--type-helper-text"
            style={{ padding: "3rem 2rem", textAlign: "center" }}
          >
            No targets on the Wall. Click <strong>Configure</strong> (gear icon) to add or enable
            targets.
          </p>
        </Column>
      </Grid>
    );
  }

  return (
    <Grid className="wall-grid">
      {/* ── Target 卡片（sm=1 / md=2 / lg=4 列）──
          卡片直接用 Tile（layer-01），在页面 background 上浮起。
          亮色：background #f4f4f4 → Tile #ffffff（白卡浮起）
          深色：background #161616 → Tile #262626（灰卡浮起） */}
      {enabled.map((s) => (
        <Column key={s.target.id} lg={4} md={4} sm={4}>
          <TargetCard
            status={s}
            history={wall.histories[s.target.id] ?? []}
            configChanges={wall.configChanges[s.target.id] ?? []}
            period={period}
          />
        </Column>
      ))}
    </Grid>
  );
}
