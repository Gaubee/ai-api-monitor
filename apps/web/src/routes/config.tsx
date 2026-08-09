import { Tile, Button, Toggle, IconButton, Grid, Column } from "@carbon/react";
import { Add as AddIcon, Edit as EditIcon, TrashCan as DeleteIcon } from "@carbon/icons-react";
import { useNavigate } from "@tanstack/react-router";
import { useWall } from "../lib/ws.ts";
import { api } from "../lib/api.ts";
import { AgentBadge } from "../components/AgentBadge.tsx";
import type { ProbeTarget } from "@api-monitor/shared";

export function ConfigPage() {
  const wall = useWall();
  const navigate = useNavigate();

  const manualTargets = wall.statuses.filter((s) => s.target.source === "manual");

  async function handleToggle(id: string) {
    await api.toggle(id);
  }

  async function handleDelete(id: string) {
    await api.remove(id);
  }

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "1.5rem",
        }}
      >
        <div>
          <h1 style={{ fontSize: "1.5rem", fontWeight: 600, margin: 0 }}>Targets</h1>
          <p
            style={{
              fontSize: "0.875rem",
              color: "var(--cds-text-secondary)",
              margin: "0.25rem 0 0",
            }}
          >
            Endpoints probed on the Wall. Toggle visibility, adjust intervals, or add custom
            targets.
          </p>
        </div>
        <Button
          renderIcon={AddIcon}
          onClick={() => navigate({ to: "/form", search: { id: undefined } })}
        >
          Add
        </Button>
      </div>

      {manualTargets.length === 0 ? (
        <Tile style={{ padding: "3rem", textAlign: "center" }}>
          <p style={{ color: "var(--cds-text-secondary)" }}>
            No custom targets yet. Click <strong>Add</strong> to create one, or enable discovered
            agents from the Wall.
          </p>
        </Tile>
      ) : (
        <Grid>
          {manualTargets.map((s) => (
            <Column key={s.target.id} lg={8} md={4} sm={2}>
              <Tile style={{ padding: "1rem", marginBottom: "1rem" }}>
                <TargetRow
                  target={s.target}
                  onToggle={() => handleToggle(s.target.id)}
                  onEdit={() => navigate({ to: "/form", search: { id: s.target.id } })}
                  onDelete={() => handleDelete(s.target.id)}
                />
              </Tile>
            </Column>
          ))}
        </Grid>
      )}
    </div>
  );
}

function TargetRow({
  target,
  onToggle,
  onEdit,
  onDelete,
}: {
  target: ProbeTarget;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: "0.5rem",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <span
            style={{
              fontWeight: 600,
              fontSize: "0.875rem",
              display: "block",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {target.providerName} / {target.model}
          </span>
          <span style={{ fontSize: "0.75rem", color: "var(--cds-text-secondary)" }}>
            {target.baseUrl}
          </span>
        </div>
        <div style={{ display: "flex", gap: "0.25rem", flexShrink: 0 }}>
          <IconButton label="Edit" kind="ghost" size="sm" onClick={onEdit}>
            <EditIcon />
          </IconButton>
          <IconButton label="Delete" kind="ghost" size="sm" onClick={onDelete}>
            <DeleteIcon />
          </IconButton>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem" }}>
        <Toggle
          id={`toggle-${target.id}`}
          size="sm"
          toggled={target.enabled}
          onToggle={onToggle}
          labelA="hidden"
          labelB="visible"
        />
        <AgentBadge agentId={target.agentId} />
        <span style={{ fontSize: "0.75rem", color: "var(--cds-text-helper)" }}>
          ok: {target.onSuccessSec}s · fail: {target.onFailSec}s
        </span>
      </div>
    </div>
  );
}
