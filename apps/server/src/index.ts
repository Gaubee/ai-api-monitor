// Server entry: serve the Hono app on Node with WebSocket support, then start
// the probe engine for all targets loaded from codex config + global config.

import { serve, upgradeWebSocket } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { cors } from "hono/cors";
import { app } from "./app.ts";
import { store } from "./store.ts";
import { engine } from "./engine.ts";
import { hub } from "./ws.ts";

const PORT = Number(process.env.PORT ?? 3001);

app.use("/api/*", cors({ origin: "*" }));

app.get(
  "/ws",
  upgradeWebSocket(() => ({
    onOpen(_evt, ws) {
      hub.add(ws as unknown as Parameters<typeof hub.add>[0]);
    },
    onMessage(evt, ws) {
      // Heartbeat: client sends "ping", reply "pong" so the client knows the
      // connection is alive (detects silently-dropped proxy connections).
      if (evt.data === "ping") {
        (ws as unknown as Parameters<typeof hub.add>[0]).send("pong");
      }
    },
    onClose(_evt, ws) {
      hub.remove(ws as unknown as Parameters<typeof hub.remove>[0]);
    },
    onError(_evt, ws) {
      hub.remove(ws as unknown as Parameters<typeof hub.remove>[0]);
    },
  })),
);

const wss = new WebSocketServer({ noServer: true });

serve(
  {
    fetch: app.fetch,
    port: PORT,
    websocket: { server: wss },
  },
  (info) => {
    console.log(`api-monitor server listening on http://localhost:${info.port}`);
  },
);

engine.syncAll(store.list());
console.log(`monitoring ${store.list().length} target(s) across ${store.getAgentProviders().length} agent provider(s)`);
