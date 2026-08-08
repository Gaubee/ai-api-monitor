// 探测公共常量。
//
// 各协议标准的具体实现（URL / 请求体 / 鉴权头）已迁至 standards.ts。
// 本文件仅保留跨协议共享的 fetch 选项。

/// Always-on fetch options envelope (caller adds auth headers per standard).
export const PROBE_TIMEOUT_MS = 30_000;
export const PROBE_HEADERS: Record<string, string> = {
  "content-type": "application/json",
};
