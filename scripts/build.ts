/*
 * build.ts — build ai-api-monitor for npm publish using Vite+ pack.
 *
 * Uses `vp pack` (tsdown-powered) to bundle all TS → single-file JS.
 * Then builds web (vite build) and copies to web/dist/.
 *
 * Output layout:
 *   dist/cli/      ← apps/cli/src/ (bundled, single file)
 *   dist/server/   ← apps/server/src/ (bundled)
 *   dist/tui/      ← apps/tui/src/ (bundled)
 *   dist/shared/   ← packages/shared/src/ (bundled)
 *   web/dist/      ← apps/web vite build
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { execSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "dist");
// 优先用项目本地 vp（CI 环境无全局 ~/.vite-plus），回退到本地开发的全局安装。
const VP = fs.existsSync(path.join(ROOT, "node_modules", ".bin", "vp"))
  ? path.join(ROOT, "node_modules", ".bin", "vp")
  : path.join(os().homedir(), ".vite-plus", "bin", "vp");

function os() {
  return require("node:os");
}

function run(cmd: string, label: string): void {
  console.log(`  ${label}...`);
  execSync(cmd, { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
}

console.log("Building ai-api-monitor with Vite+ pack...\n");

// ── Clean ──
fs.rmSync(DIST, { recursive: true, force: true });
fs.rmSync(path.join(ROOT, "web", "dist"), { recursive: true, force: true });

// ── 1. shared → dist/shared/ ──
console.log("1/5  Packing shared...");
run(
  `${VP} pack packages/shared/src/index.ts -d dist/shared -f esm --deps.never-bundle zod`,
  "shared",
);

// ── 2. server → dist/server/ ──
console.log("2/5  Packing server...");
run(`${VP} pack apps/server/src/index.ts -d dist/server -f esm --deps.never-bundle zod`, "server");

// ── 3. cli → dist/cli/ ──
console.log("3/5  Packing cli...");
run(`${VP} pack apps/cli/src/index.ts -d dist/cli -f esm --deps.never-bundle opentray`, "cli");

// ── 4. tui → dist/tui/ ──
console.log("4/6  Packing tui...");
run(
  `${VP} pack apps/tui/src/index.ts -d dist/tui -f esm --deps.never-bundle blessed --deps.never-bundle blessed-contrib`,
  "tui",
);

// ── 5. sdk → packages/sdk/dist/ ──
console.log("5/6  Packing sdk...");
run(
  `${VP} pack packages/sdk/src/index.ts -d packages/sdk/dist -f esm --deps.never-bundle zod`,
  "sdk",
);

// ── 6. web → web/dist/ ──
console.log("6/6  Building web...");
try {
  // apps/web is now React + Vite (not vite-plus managed), use vite directly.
  execSync("npx vite build", { cwd: path.join(ROOT, "apps/web"), stdio: "inherit" });
  // Vite outputs to apps/web/dist/ — copy to web/dist/ for publishing.
  const webSrc = path.join(ROOT, "apps/web/dist");
  const webDst = path.join(ROOT, "web/dist");
  if (fs.existsSync(webSrc)) {
    fs.mkdirSync(path.dirname(webDst), { recursive: true });
    fs.cpSync(webSrc, webDst, { recursive: true });
    console.log("  Copied apps/web/dist → web/dist/");
  }
} catch {
  console.error("Warning: web build failed. Continuing without web.");
}

// ── Shebang on CLI entry ──
// vp pack outputs .mjs files. The bin entry needs a shebang.
const cliEntry = fs.existsSync(path.join(DIST, "cli", "index.js"))
  ? path.join(DIST, "cli", "index.js")
  : path.join(DIST, "cli", "index.mjs");
if (fs.existsSync(cliEntry)) {
  const content = fs.readFileSync(cliEntry, "utf8");
  fs.writeFileSync(cliEntry, "#!/usr/bin/env node\n" + content, "utf8");
  fs.chmodSync(cliEntry, 0o755);
  console.log(`Added shebang to ${path.relative(ROOT, cliEntry)}`);
}

// ── Summary ──
function countFiles(dir: string): number {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += countFiles(path.join(dir, e.name));
    else n++;
  }
  return n;
}
const distCount = countFiles(DIST);
const webCount = fs.existsSync(path.join(ROOT, "web", "dist"))
  ? countFiles(path.join(ROOT, "web", "dist"))
  : 0;
console.log(`\nDone: ${distCount} files in dist/, ${webCount} files in web/dist/`);
