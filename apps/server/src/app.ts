// Hono HTTP routes: targets CRUD + history + toggle + probe + providers.

import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { ProbeTargetInputSchema, ProbeDetailSchema } from "@api-monitor/shared";
import { z } from "zod/v4";

/// SDK 注入 body：targetId + 完整 ProbeDetail。
const IngestBodySchema = z.object({
  targetId: z.string(),
  detail: ProbeDetailSchema,
});
import { store } from "./store.ts";
import { engine } from "./engine.ts";
import { hub } from "./ws.ts";
import { maybeFireWebhook } from "./webhook.ts";
import { listAgents } from "./agents/index.ts";

export const app = new Hono();

app.get("/api/targets", (c) => c.json(store.listStatus()));
/// Discovered agent providers (Codex, Claude Code, OpenCode, ZCode, Pi, Qoder, Trae, Gemini CLI).
app.get("/api/agents", (c) =>
  c.json({
    agents: listAgents(),
    providers: store.getAgentProviders(),
  }),
);

app.post("/api/targets", zValidator("json", ProbeTargetInputSchema), (c) => {
  const input = c.req.valid("json");
  const target = store.create(input);
  engine.start(target);
  return c.json(target, 201);
});

app.patch("/api/targets/:id", zValidator("json", ProbeTargetInputSchema), (c) => {
  const id = c.req.param("id");
  const input = c.req.valid("json");
  const target = store.update(id, input);
  if (!target) return c.json({ error: "not found" }, 404);
  engine.start(target);
  return c.json(target);
});

app.patch("/api/targets/:id/toggle", (c) => {
  // Toggle enabled (visibility on wall). Disabled targets are hidden from wall
  // and never probed. Does NOT affect paused state.
  const id = c.req.param("id");
  const target = store.toggle(id);
  if (!target) return c.json({ error: "not found" }, 404);
  if (target.enabled && !target.paused) engine.start(target);
  else engine.stop(id);
  return c.json(target);
});

app.patch("/api/targets/:id/toggle-pause", (c) => {
  // Toggle paused (suspend probing but keep on wall). Paused targets remain
  // visible on the wall but are not probed. Does NOT affect enabled state.
  const id = c.req.param("id");
  const target = store.togglePause(id);
  if (!target) return c.json({ error: "not found" }, 404);
  if (target.enabled && !target.paused) engine.start(target);
  else engine.stop(id);
  return c.json(target);
});

app.delete("/api/targets/:id", (c) => {
  const id = c.req.param("id");
  engine.stop(id);
  const removed = store.remove(id);
  if (!removed) return c.json({ error: "not found" }, 404);
  return c.json({ ok: true });
});

app.get("/api/targets/:id/history", (c) => {
  const id = c.req.param("id");
  return c.json(store.history(id));
});

/// Full detail of the last probe (request headers/body + response body),
/// for debugging in the UI. Returns null if never probed.
app.get("/api/targets/:id/last-probe", (c) => {
  const id = c.req.param("id");
  return c.json(store.getLastProbe(id));
});

app.post("/api/targets/:id/probe", (c) => {
  const id = c.req.param("id");
  void engine.probe(id);
  return c.json({ ok: true });
});

/// SDK 一次性注入：提交完整的 request-response（替代 ping-pong）。
/// body = { targetId, detail: ProbeDetail }。targetId 放 body 避免 URL 编码问题。
app.post("/api/ingest", zValidator("json", IngestBodySchema), (c) => {
  const { targetId, detail } = c.req.valid("json");
  const prevOk = store.ingestRecord(targetId, detail);
  if (prevOk === null) return c.json({ error: "target not found" }, 404);
  hub.pushWall();
  hub.pushTray();
  void maybeFireWebhook(targetId, prevOk, detail.ok, store.prefs);
  return c.json({ ok: true });
});
