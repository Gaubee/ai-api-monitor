import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import path from "node:path";

// The server port is injected by the CLI via API_MONITOR_SERVER_PORT env var.
// Falls back to 3001 for standalone dev usage.
const serverPort = process.env.API_MONITOR_SERVER_PORT ?? "3001";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve("./src"),
    },
  },
  css: {
    preprocessorOptions: {
      // Sass modern-compiler API（配合 sass-embedded）。类型断言绕过新旧 API 枚举不匹配。
      scss: {
        api: "modern-compiler",
        loadPaths: ["node_modules", "../../node_modules"],
      } as never,
    },
  },
  server: {
    proxy: {
      "/api": `http://localhost:${serverPort}`,
      "/ws": { target: `ws://localhost:${serverPort}`, ws: true },
    },
  },
});
