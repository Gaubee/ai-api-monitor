// Minimal Svelte 5 runes-based toast. No external dependency — uses $state in
// a .svelte.ts module. The App.svelte renders the toasts array.

interface ToastItem {
  id: number;
  message: string;
  type: "success" | "error" | "info";
}

class ToastStore {
  items = $state<ToastItem[]>([]);
  private nextId = 1;

  show(message: string, type: ToastItem["type"] = "info", durationMs = 4000) {
    const id = this.nextId++;
    this.items = [...this.items, { id, message, type }];
    setTimeout(() => this.dismiss(id), durationMs);
  }

  success(message: string) {
    this.show(message, "success");
  }
  error(message: string) {
    this.show(message, "error", 6000);
  }

  dismiss(id: number) {
    this.items = this.items.filter((t) => t.id !== id);
  }
}

export const toast = new ToastStore();
