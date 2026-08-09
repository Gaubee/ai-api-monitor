// Intent: global Carbon shell; live monitor controls; application-brand identity.
// Original request (2026-08-09): use the selected Scope Echo icon for the WebUI favicon and top-left logo.
import { useState, useEffect, useSyncExternalStore } from "react";
import {
  Header,
  HeaderName,
  HeaderGlobalBar,
  HeaderGlobalAction,
  SkipToContent,
  Content,
  Select,
  SelectItem,
  Tag,
  ToastNotification,
} from "@carbon/react";
import {
  Notification as NotifyIcon,
  NotificationOff as NotifyOffIcon,
  Asleep as DarkIcon,
  Sunrise as LightIcon,
  Settings as ConfigIcon,
  ArrowLeft as BackIcon,
} from "@carbon/icons-react";
import { Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useWall, setNotifyEnabled } from "../lib/ws.ts";
import { toggleTheme, getTheme, onThemeChange } from "../styles/theme.ts";
import { getPeriod, setPeriod, subscribePeriod, PERIOD_OPTIONS } from "../lib/period.ts";

export function RootLayout() {
  const wall = useWall();
  const location = useLocation();
  const navigate = useNavigate();
  const [theme, setThemeState] = useState(getTheme());
  const period = useSyncExternalStore(subscribePeriod, getPeriod, getPeriod);

  useEffect(() => onThemeChange(setThemeState), []);

  useEffect(() => {
    if (wall.recovery && wall.prefs.notifyEnabled) {
      showToast({
        kind: "success",
        title: "Recovered",
        subtitle: `${wall.recovery.providerName} / ${wall.recovery.model}`,
      });
    }
  }, [wall.recovery]);

  useEffect(() => {
    if (wall.failure && wall.prefs.notifyEnabled) {
      showToast({
        kind: "error",
        title: "Failed",
        subtitle: `${wall.failure.providerName} / ${wall.failure.model}`,
      });
    }
  }, [wall.failure]);

  const enabledTargets = wall.statuses.filter((s) => s.target.enabled);
  const okCount = enabledTargets.filter((s) => s.probed && s.lastOk).length;
  const isSubPage = location.pathname !== "/";

  return (
    <>
      <Header aria-label="API Monitor">
        <SkipToContent />
        {isSubPage && (
          <HeaderGlobalAction aria-label="Back to Wall" onClick={() => void navigate({ to: "/" })}>
            <BackIcon />
          </HeaderGlobalAction>
        )}
        <HeaderName prefix="">
          <img className="header-brand-logo" src="/favicon/api-monitor-512.png" alt="" />
          <span>API Monitor</span>
        </HeaderName>

        {/* 状态信息放在 HeaderGlobalBar 里（Carbon UIShell 规范） */}
        <HeaderGlobalBar>
          {/* 状态标签：ok 计数 + 连接状态（直接作为 HeaderGlobalBar 子元素） */}
          <Tag
            type={okCount === enabledTargets.length ? "green" : "high-contrast"}
            size="sm"
            className="header-status-tag"
          >
            {okCount}/{enabledTargets.length} ok
          </Tag>
          <Tag
            type={wall.connected ? "green" : "high-contrast"}
            size="sm"
            className="header-status-tag"
          >
            {wall.connected ? "Live" : "Reconnecting…"}
          </Tag>

          {/* Global Window 时间窗口——收敛到 Header 的 inline Select（仅首页显示） */}
          {location.pathname === "/" && (
            <Select
              id="global-window"
              size="sm"
              inline
              hideLabel
              className="header-window-select"
              value={period}
              onChange={(e) => setPeriod(e.target.value as typeof period)}
            >
              {PERIOD_OPTIONS.map((p) => (
                <SelectItem key={p} value={p} text={p} />
              ))}
            </Select>
          )}

          <HeaderGlobalAction
            aria-label="Toggle notifications"
            onClick={() => setNotifyEnabled(!wall.prefs.notifyEnabled)}
            tooltipAlignment="end"
          >
            {wall.prefs.notifyEnabled ? <NotifyIcon /> : <NotifyOffIcon />}
          </HeaderGlobalAction>
          <HeaderGlobalAction
            aria-label="Toggle theme"
            onClick={toggleTheme}
            tooltipAlignment="end"
          >
            {theme === "g100" ? <LightIcon /> : <DarkIcon />}
          </HeaderGlobalAction>
          {location.pathname === "/" ? (
            <HeaderGlobalAction
              aria-label="Configure"
              onClick={() => void navigate({ to: "/config" })}
              tooltipAlignment="end"
            >
              <ConfigIcon />
            </HeaderGlobalAction>
          ) : null}
        </HeaderGlobalBar>
      </Header>

      <Content id="main-content">
        <Outlet />
      </Content>

      <ToastContainer />
    </>
  );
}

// ── 轻量 toast 容器（替代旧 DOM toast）──

interface ToastItem {
  id: number;
  kind: "success" | "error";
  title: string;
  subtitle: string;
}

let toastId = 0;
const toastListeners = new Set<(toasts: ToastItem[]) => void>();
let toasts: ToastItem[] = [];

function showToast(t: Omit<ToastItem, "id">): void {
  const item = { ...t, id: ++toastId };
  toasts = [...toasts, item];
  toastListeners.forEach((fn) => fn(toasts));
  setTimeout(() => {
    toasts = toasts.filter((i) => i.id !== item.id);
    toastListeners.forEach((fn) => fn(toasts));
  }, 5000);
}

function ToastContainer() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const listener = (t: ToastItem[]) => setItems(t);
    toastListeners.add(listener);
    return () => {
      toastListeners.delete(listener);
    };
  }, []);

  return (
    <div
      style={{
        position: "fixed",
        top: "4rem",
        right: "1rem",
        zIndex: 10000,
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
      }}
    >
      {items.map((t) => (
        <ToastNotification
          key={t.id}
          kind={t.kind}
          title={t.title}
          subtitle={t.subtitle}
          timeout={5000}
          onClose={() => {
            toasts = toasts.filter((i) => i.id !== t.id);
            toastListeners.forEach((fn) => fn(toasts));
          }}
        />
      ))}
    </div>
  );
}
