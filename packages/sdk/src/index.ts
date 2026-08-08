// @jixo/ai-api-monitor-sdk
//
// 让开发者通过编程方式注入 request-response 数据到 ai-api-monitor，
// 替代 ping-pong 探测。支持一次性注入和流式注入两种模式，
// 以及进程内事件订阅（比 webhook 更高效）。
//
// Quick start:
//   import { createMonitor } from "@jixo/ai-api-monitor-sdk";
//
//   const monitor = createMonitor({ serverUrl: "http://localhost:3001" });
//   monitor.connect();
//   monitor.on("transition", (e) => console.log(e.event, e.targetId));
//
//   // 一次性注入
//   await monitor.inject("target-id", { at: Date.now(), url: "...", ... });
//
//   // 流式注入（自动包装 fetch）
//   const { response, body } = await injectFetchStream(monitor, "target-id", url, init);

export { MonitorClient, InjectSession } from "./client.ts";
export { injectFetch, injectFetchStream } from "./inject.ts";
export type {
  ProbeDetail,
  InjectRequest,
  InjectEndOptions,
  TransitionEvent,
  WebhookConfig,
  EventListener,
  EventType,
} from "./types.ts";

import { MonitorClient, type MonitorClientOptions } from "./client.ts";

/// 快捷工厂：创建 + 可选自动连接。
export function createMonitor(
  opts: MonitorClientOptions & { autoConnect?: boolean },
): MonitorClient {
  const { autoConnect = true, ...clientOpts } = opts;
  const client = new MonitorClient(clientOpts);
  if (autoConnect) client.connect();
  return client;
}
