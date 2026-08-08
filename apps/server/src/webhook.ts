// Webhook 触发：探测状态 transition 时 POST 外部 URL。
//
// 与 SDK 的进程内事件订阅互补：webhook 适用于非 SDK 用户（HTTP 回调），
// SDK 用户可用 client.on('transition') 直接订阅 WS 投影，无 fetch 成本。

import type { AppPrefs } from "@api-monitor/shared";
import { store } from "./store.ts";

interface WebhookPayload {
  targetId: string;
  event: "failure" | "recovery";
  at: number;
  ok: boolean;
  latencyMs: number;
  providerName: string;
  model: string;
}

/// 检测 transition 并按 prefs.webhook 配置触发回调。
/// prevOk 是变化前的 ok 状态；ok 是当前 ok 状态。
export async function maybeFireWebhook(
  targetId: string,
  prevOk: boolean,
  ok: boolean,
  prefs: AppPrefs,
): Promise<void> {
  const wh = prefs.webhook;
  if (!wh?.enabled || !wh.url) return;

  const isFailure = prevOk && !ok; // ok→down
  const isRecovery = !prevOk && ok; // down→ok

  if (isFailure && !wh.onFailure) return;
  if (isRecovery && !wh.onRecovery) return;
  if (!isFailure && !isRecovery) return; // 状态未变

  const state = store.get(targetId);
  if (!state) return;

  const payload: WebhookPayload = {
    targetId,
    event: isFailure ? "failure" : "recovery",
    at: Date.now(),
    ok,
    latencyMs: state.lastLatencyMs,
    providerName: state.target.providerName,
    model: state.target.model,
  };

  try {
    await fetch(wh.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // webhook 失败不影响主流程（静默丢弃，下次 transition 再试）。
  }
}
