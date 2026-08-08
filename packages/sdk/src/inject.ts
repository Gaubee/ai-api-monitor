// 便捷注入助手：包装 fetch 调用，自动注入 request-response 到 monitor。
//
// 两种模式：
//   injectFetch：一次性注入（fetch 完成后 POST /api/ingest）
//   injectFetchStream：流式注入（fetch 响应流边读边注入）

import type { MonitorClient } from "./client.ts";
import type { ProbeDetail } from "./types.ts";

/// 脱敏请求头（authorization/x-api-key mask）。
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase();
    if (lower === "authorization" || lower === "x-api-key") {
      out[k] = v.length > 12 ? `${v.slice(0, 8)}…****` : "****";
    } else {
      out[k] = v;
    }
  }
  return out;
}

/// 一次性注入：执行一次 fetch，把完整 request-response 注入 monitor。
/// 不暂停内部定时器（一次性场景）。
export async function injectFetch(
  client: MonitorClient,
  targetId: string,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = init?.method ?? "GET";
  const headers: Record<string, string> = {};
  if (init?.headers) {
    const h = init.headers;
    if (h instanceof Headers) {
      h.forEach((v, k) => (headers[k] = v));
    } else if (Array.isArray(h)) {
      for (const [k, v] of h) headers[k] = v;
    } else {
      Object.assign(headers, h);
    }
  }
  const body = typeof init?.body === "string" ? init.body : "";
  const startedAt = Date.now();

  let res: Response;
  let responseBody: string;
  try {
    res = await fetch(input, init);
    responseBody = await res.text();
  } catch (err) {
    // 网络层失败也注入。
    const detail: ProbeDetail = {
      at: Date.now(),
      url,
      method,
      requestHeaders: redactHeaders(headers),
      requestBody: body,
      status: 0,
      responseBody: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      ok: false,
      latencyMs: Date.now() - startedAt,
      reason: "connect_failed",
    };
    await client.inject(targetId, detail);
    throw err;
  }

  const latencyMs = Date.now() - startedAt;
  const detail: ProbeDetail = {
    at: Date.now(),
    url,
    method,
    requestHeaders: redactHeaders(headers),
    requestBody: body,
    status: res.status,
    responseBody,
    ok: res.ok,
    latencyMs,
    reason: res.ok ? "" : `HTTP ${res.status}`,
  };
  await client.inject(targetId, detail);
  return res;
}

/// 流式注入：执行 fetch 并流式读取响应，边读边注入到 monitor。
/// begin 时暂停内部定时器，end 时恢复。
/// 返回原始 Response（body 已消费，需用返回的 text）。
export async function injectFetchStream(
  client: MonitorClient,
  targetId: string,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<{ response: Response; body: string }> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = init?.method ?? "GET";
  const headers: Record<string, string> = {};
  if (init?.headers) {
    const h = init.headers;
    if (h instanceof Headers) {
      h.forEach((v, k) => (headers[k] = v));
    } else if (Array.isArray(h)) {
      for (const [k, v] of h) headers[k] = v;
    } else {
      Object.assign(headers, h);
    }
  }
  const body = typeof init?.body === "string" ? init.body : "";
  const startedAt = Date.now();

  const res = await fetch(input, init);

  // begin 注入
  const session = client.injectStream(targetId, {
    url,
    method,
    headers,
    body,
    startedAt,
  });

  // 流式读取响应体
  const chunks: string[] = [];
  const reader = res.body?.getReader();
  if (reader) {
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      chunks.push(chunk);
      session.onChunk(chunk);
    }
  }

  const fullBody = chunks.join("");

  // end 注入
  session.end({
    status: res.status,
    ok: res.ok,
    reason: res.ok ? "" : `HTTP ${res.status}`,
  });

  return { response: res, body: fullBody };
}
