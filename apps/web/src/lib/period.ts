// 全局时间窗口状态（period）—— Header 的 Select 和 Wall 页面共享。
// 用轻量外部 store 模式（同 theme.ts），避免 Context 穿透层级。

const PERIODS = ["1h", "3h", "12h", "1d", "3d", "7d"] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_OPTIONS = PERIODS;

const STORAGE_KEY = "api-monitor-period";

function getInitial(): Period {
  if (typeof localStorage !== "undefined") {
    const saved = localStorage.getItem(STORAGE_KEY) as Period | null;
    if (saved && PERIODS.includes(saved)) return saved;
  }
  return "1h";
}

let current: Period = getInitial();
const listeners = new Set<(p: Period) => void>();

export function getPeriod(): Period {
  return current;
}

export function setPeriod(p: Period): void {
  if (p === current) return;
  current = p;
  localStorage.setItem(STORAGE_KEY, p);
  listeners.forEach((fn) => fn(p));
}

export function subscribePeriod(fn: (p: Period) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
