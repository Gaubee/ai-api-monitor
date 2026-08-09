/// 脱敏 API key：保留首 4 + 尾 4，中间省略。短 key 全掩码。
export function maskApiKey(key: string): string {
  if (!key) return "—";
  if (key.length <= 12) return "•".repeat(Math.min(key.length, 8));
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

/// 从完整 URL 提取 host（去协议），用于紧凑展示。
export function hostFromUrl(url: string): string {
  try {
    return new URL(url).host + new URL(url).pathname.replace(/\/$/, "");
  } catch {
    return url;
  }
}

/// 格式化延迟为可读字符串。
export function fmtLatency(ms: number): string {
  if (ms < 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/// 格式化时间为 HH:MM。
export function fmtTime(t: number): string {
  return new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/// 格式化相对时间（"5m ago"）。
export function fmtAgo(t: number): string {
  const diff = Date.now() - t;
  if (diff < 60_000) return "just now";
  const min = Math.floor(diff / 60_000);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}
