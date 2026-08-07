// REST API client: typed fetch wrappers over the Hono backend.

import type {
  ProbeTarget,
  ProbeTargetInput,
  Sample,
  AgentProvider,
  ProbeDetail,
} from "@api-monitor/shared";

const BASE = "/api";

export interface TargetStatus {
  target: ProbeTarget;
  probed: boolean;
  lastOk: boolean;
  lastLatencyMs: number;
  lastAtMs: number;
  consecutiveFailures: number;
  probeCount: number;
}

async function json<T>(resPromise: Promise<Response>): Promise<T> {
  const res = await resPromise;
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export const api = {
  list: () => json<TargetStatus[]>(fetch(`${BASE}/targets`)),
  agents: () =>
    json<{ agents: { id: string; name: string }[]; providers: AgentProvider[] }>(
      fetch(`${BASE}/agents`),
    ),
  history: (id: string) =>
    json<Sample[]>(fetch(`${BASE}/targets/${encodeURIComponent(id)}/history`)),
  lastProbe: (id: string) =>
    json<ProbeDetail | null>(fetch(`${BASE}/targets/${encodeURIComponent(id)}/last-probe`)),
  create: (input: ProbeTargetInput) =>
    json<ProbeTarget>(
      fetch(`${BASE}/targets`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    ),
  update: (id: string, input: ProbeTargetInput) =>
    json<ProbeTarget>(
      fetch(`${BASE}/targets/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    ),
  toggle: (id: string) =>
    json<ProbeTarget>(
      fetch(`${BASE}/targets/${encodeURIComponent(id)}/toggle`, { method: "PATCH" }),
    ),
  togglePause: (id: string) =>
    json<ProbeTarget>(
      fetch(`${BASE}/targets/${encodeURIComponent(id)}/toggle-pause`, { method: "PATCH" }),
    ),
  remove: (id: string) =>
    json<{ ok: boolean }>(fetch(`${BASE}/targets/${encodeURIComponent(id)}`, { method: "DELETE" })),
  probe: (id: string) =>
    json<{ ok: boolean }>(
      fetch(`${BASE}/targets/${encodeURIComponent(id)}/probe`, { method: "POST" }),
    ),
};
