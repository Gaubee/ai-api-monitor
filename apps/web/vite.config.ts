import { defineConfig, lazyPlugins } from "vite-plus";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// The server port is injected by the CLI via API_MONITOR_SERVER_PORT env var.
// Falls back to 3001 for standalone `pnpm dev:web` usage.
const serverPort = process.env.API_MONITOR_SERVER_PORT ?? "3001";

export default defineConfig({
  plugins: lazyPlugins(() => [tailwindcss(), svelte()]),
  resolve: {
    alias: {
      $lib: path.resolve("./src/lib"),
    },
  },
  server: {
    proxy: {
      "/api": `http://localhost:${serverPort}`,
      "/ws": { target: `ws://localhost:${serverPort}`, ws: true },
    },
  },
});
