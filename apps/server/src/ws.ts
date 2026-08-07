// WebSocket hub: tracks clients and broadcasts probe results + target changes.

import type { WsMessage, ProbeResult } from "@api-monitor/shared";

interface HonoWs {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

const OPEN = 1;
const CLOSED = 3;
const CLOSING = 2;

class WsHub {
  private clients = new Set<HonoWs>();

  add(ws: HonoWs): void {
    this.clients.add(ws);
  }
  remove(ws: HonoWs): void {
    this.clients.delete(ws);
  }

  get size(): number {
    return this.clients.size;
  }

  broadcast(msg: WsMessage): void {
    const text = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState === OPEN) ws.send(text);
      else if (ws.readyState === CLOSED || ws.readyState === CLOSING) this.clients.delete(ws);
    }
  }

  broadcastProbe(result: ProbeResult): void {
    this.broadcast({ type: "probe-result", result });
  }

  broadcastTargetsChanged(): void {
    this.broadcast({ type: "targets-changed" });
  }
}

export const hub = new WsHub();
