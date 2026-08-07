// DOM-direct toast fallback. svelte-sonner's store-based approach doesn't work
// reliably in the pure Vite + Svelte 5 setup (the toast() call and the
// <Toaster /> component end up with separate module instances via Vite's dep
// optimization, so the internal store never syncs). Direct DOM manipulation
// is bulletproof and has zero dependency on Svelte's reactivity system.

interface ToastOptions {
  type?: "success" | "error" | "info";
  durationMs?: number;
}

function show(message: string, opts: ToastOptions = {}): void {
  const type = opts.type ?? "info";
  const durationMs = opts.durationMs ?? 4000;
  const container = getContainer();
  const el = document.createElement("div");
  const bg = type === "success" ? "#22c55e" : type === "error" ? "#ef4444" : "#1f2937";
  el.style.cssText = `display:flex;align-items:center;gap:8px;padding:12px 16px;border-radius:8px;font-size:14px;box-shadow:0 4px 12px rgba(0,0,0,0.15);background:${bg};color:#fff;pointer-events:auto;transition:opacity 0.3s;opacity:1;max-width:400px;`;
  el.textContent = message;
  const closeBtn = document.createElement("button");
  closeBtn.textContent = "✕";
  closeBtn.style.cssText =
    "margin-left:8px;opacity:0.6;cursor:pointer;background:none;border:none;color:inherit;font-size:14px;";
  closeBtn.onclick = () => dismiss(el);
  el.appendChild(closeBtn);
  container.appendChild(el);
  setTimeout(() => dismiss(el), durationMs);
}

function getContainer(): HTMLElement {
  let el = document.getElementById("__toast_container");
  if (!el) {
    el = document.createElement("div");
    el.id = "__toast_container";
    el.style.cssText =
      "position:fixed;bottom:16px;right:16px;z-index:9999;display:flex;flex-direction:column;gap:8px;pointer-events:none;";
    document.body.appendChild(el);
  }
  return el;
}

function dismiss(el: HTMLElement): void {
  el.style.opacity = "0";
  setTimeout(() => el.remove(), 300);
}

export const toast = {
  success(message: string) {
    show(message, { type: "success" });
  },
  error(message: string) {
    show(message, { type: "error", durationMs: 6000 });
  },
  info(message: string) {
    show(message, { type: "info" });
  },
};
