import { defineConfig } from "vite-plus";

export default defineConfig({
  // staged 只跑格式化。type-aware lint（typeCheck）依赖全项目类型上下文，
  // 在 lint-staged 的部分文件模式下会产生 TS2591 假阳性（找不到 @types/node），
  // 因此完整检查交给 CI 的 `vp check` 全量执行。
  // 仅匹配 oxfmt 支持的扩展名（svelte/css 不支持，由 svelte preprocess 处理）。
  staged: {
    "*.{ts,tsx,js,jsx,mjs,cjs,json,md,yml,yaml}": "vp fmt --write",
  },
  fmt: {},
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
