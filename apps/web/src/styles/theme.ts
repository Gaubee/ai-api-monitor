// 主题管理：Carbon g10（浅）/ g100（深）切换。
// 替代 Svelte 的 mode-watcher。通过 <html data-carbon-theme="g100"> 属性切换。

export type Theme = "g10" | "g100";

const STORAGE_KEY = "api-monitor-theme";

function getInitialTheme(): Theme {
  if (typeof localStorage !== "undefined") {
    const saved = localStorage.getItem(STORAGE_KEY) as Theme | null;
    if (saved === "g10" || saved === "g100") return saved;
  }
  // 默认跟随系统偏好
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
  ) {
    return "g100";
  }
  return "g10";
}

let currentTheme: Theme = getInitialTheme();
const listeners = new Set<(theme: Theme) => void>();

function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute("data-carbon-theme", theme);
}

/// 初始化主题（在应用启动时调用）。
export function initTheme(): void {
  applyTheme(currentTheme);
}

/// 获取当前主题。
export function getTheme(): Theme {
  return currentTheme;
}

/// 切换主题。
export function toggleTheme(): void {
  setTheme(currentTheme === "g10" ? "g100" : "g10");
}

/// 设置主题。
export function setTheme(theme: Theme): void {
  currentTheme = theme;
  applyTheme(theme);
  localStorage.setItem(STORAGE_KEY, theme);
  listeners.forEach((fn) => fn(theme));
}

/// 订阅主题变化。
export function onThemeChange(listener: (theme: Theme) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
