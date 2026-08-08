// Server entry: serve the Hono app on Node with WebSocket support, then start
// the probe engine for all targets loaded from codex config + global config.

import { serve, upgradeWebSocket } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { cors } from "hono/cors";
import * as fs from "node:fs";
import * as path from "node:path";
import { ClientMsgSchema } from "@api-monitor/shared";
import { app } from "./app.ts";
import { store } from "./store.ts";
import { engine } from "./engine.ts";
import { hub } from "./ws.ts";
import { maybeFireWebhook } from "./webhook.ts";

const PORT = Number(process.env.PORT ?? 3001);

app.use("/api/*", cors({ origin: "*" }));

// WebSocket 路由必须在静态文件 catch-all (/*) 之前注册，
// 否则 upgrade 请求会被 catch-all 拦截，WS 连接失败。
app.get(
  "/ws",
  upgradeWebSocket(() => ({
    onOpen(_evt, ws) {
      hub.add(ws as unknown as Parameters<typeof hub.add>[0]);
    },
    onMessage(evt, ws) {
      const raw = evt.data;
      // 心跳：文本帧 "ping" → 回 "pong"。
      if (raw === "ping") {
        (ws as unknown as Parameters<typeof hub.add>[0]).send("pong");
        return;
      }
      // 业务上行：subscribe / set-prefs / inject-*（JSON）。
      if (typeof raw !== "string") return;
      try {
        const msg = ClientMsgSchema.parse(JSON.parse(raw));
        const w = ws as unknown as Parameters<typeof hub.add>[0];
        if (msg.type === "subscribe") {
          hub.subscribe(w, msg.projection);
        } else if (msg.type === "set-prefs") {
          store.setPrefs(msg.prefs);
        } else if (msg.type === "inject-begin") {
          // 暂停内部定时器（引用计数 +1），创建注入会话。
          engine.pauseForInject(msg.targetId);
          const ok = store.startInjectSession(msg.targetId, msg.request);
          if (!ok) {
            // target 不存在，立即恢复计数避免泄漏。
            engine.resumeFromInject(msg.targetId);
          }
        } else if (msg.type === "inject-chunk") {
          // 累积响应文本，解析 SSE 首个 data event 时间戳。
          store.appendInjectChunk(msg.targetId, msg.chunk);
        } else if (msg.type === "inject-end") {
          // 构造完整 ProbeDetail，记录结果，恢复定时器（计数归零时）。
          const result = store.finishInjectSession(msg.targetId, {
            status: msg.status,
            ok: msg.ok,
            reason: msg.reason,
          });
          if (result) {
            hub.pushWall();
            hub.pushTray();
            void maybeFireWebhook(msg.targetId, result.prevOk, msg.ok, store.prefs);
          }
          engine.resumeFromInject(msg.targetId);
        }
      } catch {
        /* 无效 JSON，忽略 */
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

// Serve static web UI if web/dist/ exists (published mode).
// In monorepo dev, the web is served by Vite on a separate port.
// 注意：此 catch-all 必须在所有具名路由 (/api, /ws) 之后注册。
const webDist = path.resolve(import.meta.dirname, "../../web/dist");
if (fs.existsSync(webDist)) {
  const MIME: Record<string, string> = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
  };
  app.get("/*", async (c) => {
    let relPath = c.req.path;
    if (relPath === "/" || relPath === "") relPath = "/index.html";
    // SPA fallback: if path doesn't start with /assets/ and has no extension, serve index.html
    const fullPath = path.join(webDist, relPath);
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath);
      return c.body(fs.readFileSync(fullPath), 200, {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
      });
    }
    // Fallback to index.html for SPA routes.
    const indexPath = path.join(webDist, "index.html");
    if (fs.existsSync(indexPath)) {
      return c.body(fs.readFileSync(indexPath), 200, { "Content-Type": "text/html" });
    }
    return c.text("Not found", 404);
  });
}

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
console.log(
  `monitoring ${store.list().length} target(s) across ${store.getAgentProviders().length} agent provider(s)`,
);
