// WebSocket hub: 投影订阅模型。
//
// 客户端连接后发 subscribe 声明要哪个投影（wall / tray）。
// hub 维护两个客户端集合，在状态变更时重新计算投影并推送。
// tray 投影内含 transition（down→ok / ok→down）检测——hub 对比上一帧。

import type { ServerMsg, TransitionEvent } from "@api-monitor/shared";
import { store } from "./store.ts";

interface HonoWs {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

const OPEN = 1;
const CLOSED = 3;
const CLOSING = 2;

class WsHub {
  /// 订阅 wall 投影的客户端（Web/TUI 主视图 + 配置页面）。
  private wallClients = new Set<HonoWs>();
  /// 订阅 tray 投影的客户端（daemon tray）。
  private trayClients = new Set<HonoWs>();

  /// tray 投影的上一帧状态（用于 transition diff 检测）。
  private prevTrayOk = new Map<string, boolean>();
  /// 最近一次 transition（供新连上的 tray 客户端立即获知）。
  private lastTransition: TransitionEvent | null = null;

  add(_ws: HonoWs): void {
    // 客户端还未 subscribe，暂不分配到任何投影组。
    // subscribe 在 onMessage 里处理。
  }

  remove(ws: HonoWs): void {
    this.wallClients.delete(ws);
    this.trayClients.delete(ws);
  }

  /// 客户端订阅投影：注册到对应集合 + 立即推送当前投影快照。
  subscribe(ws: HonoWs, projection: "wall" | "tray"): void {
    if (projection === "wall") {
      this.wallClients.add(ws);
      this.send(ws, this.buildWallMsg());
    } else {
      this.trayClients.add(ws);
      this.send(ws, this.buildTrayMsg());
    }
  }

  private send(ws: HonoWs, msg: ServerMsg): void {
    if (ws.readyState === OPEN) ws.send(JSON.stringify(msg));
  }

  private broadcast(clients: Set<HonoWs>, msg: ServerMsg): void {
    const text = JSON.stringify(msg);
    for (const ws of clients) {
      if (ws.readyState === OPEN) ws.send(text);
      else if (ws.readyState === CLOSED || ws.readyState === CLOSING) clients.delete(ws);
    }
  }

  /// wall 投影变更时推送（probe 完成 / target CRUD / prefs 变更）。
  pushWall(): void {
    if (this.wallClients.size === 0) return;
    this.broadcast(this.wallClients, this.buildWallMsg());
  }

  /// tray 投影变更时推送。内含 transition diff 检测。
  pushTray(): void {
    if (this.trayClients.size === 0) return;
    this.broadcast(this.trayClients, this.buildTrayMsg());
  }

  private buildWallMsg(): ServerMsg {
    const p = store.computeWallProjection();
    return {
      type: "state",
      projection: "wall",
      targets: p.targets,
      histories: p.histories,
      configChanges: p.configChanges,
      agentProviders: p.agentProviders,
      prefs: p.prefs,
    };
  }

  private buildTrayMsg(): ServerMsg {
    const targets = store.computeTrayTargets();
    // transition diff：对比上一帧的 ok 状态，检测 down→ok / ok→down。
    for (const t of targets) {
      const prev = this.prevTrayOk.get(t.id);
      if (prev !== undefined && prev !== t.ok) {
        const state = store.get(t.id);
        if (state) {
          this.lastTransition = {
            type: t.ok ? "recovery" : "failure",
            targetId: t.id,
            providerName: state.target.providerName,
            model: state.target.model,
            at: Date.now(),
          };
        }
      }
    }
    this.prevTrayOk = new Map(targets.map((t) => [t.id, t.ok]));
    return {
      type: "state",
      projection: "tray",
      tray: {
        targets,
        transition: this.lastTransition,
        notifyEnabled: store.prefs.notifyEnabled,
      },
    };
  }
}

export const hub = new WsHub();
