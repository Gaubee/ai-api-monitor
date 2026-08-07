/*
 * portless — portless 代理的检测与前台交互启动。
 *
 * 设计要点（需求来源 2026-08-07）：
 *   1. portless 是「扩展能力」，本地端口始终独立可用。portless URL 仅作展示增强。
 *   2. portless 服务可能未启动。daemon 是 detached 无 TTY 进程，无法交互；
 *      因此「检测 + 询问自动启动」必须在前台 CLI 进程（本文件被 index.ts 调用）完成，
 *      确保 daemon 启动时 portless 已就绪，daemon 内 detectPortless 即可直接命中。
 *
 * 依赖 portless CLI：
 *   - `portless service status`：始终 exit 0，权威信号为 `Proxy on <port>: responding|not responding`
 *   - `portless proxy start`：端口 <1024 时内部自动 sudo 提权（需前台 TTY 输密码）
 */

import { spawnSync } from "node:child_process";
import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

/// portless 是否在 PATH 中可用。
export function isPortlessInstalled(): boolean {
  try {
    const r = spawnSync("portless", ["--version"], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

export interface PortlessStatus {
  /// portless 代理是否正在响应（权威信号）。
  running: boolean;
  /// 原始 `Proxy on <port>` 文本，便于日志。
  proxyLine: string | null;
}

/// 通过 `portless service status` 解析代理运行状态。
/// 该命令始终 exit 0，必须解析 stdout 中的 `Proxy on ...: responding|not responding`。
export function getPortlessStatus(): PortlessStatus {
  try {
    const r = spawnSync("portless", ["service", "status"], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (r.status !== 0) return { running: false, proxyLine: null };
    const line = r.stdout
      .split("\n")
      .find((l) => /^\s*Proxy on\s+\d+:/.test(l))
      ?.trim();
    if (!line) return { running: false, proxyLine: null };
    return { running: /:\s*responding\s*$/.test(line), proxyLine: line };
  } catch {
    return { running: false, proxyLine: null };
  }
}

/// 为指定端口注册 portless 别名，返回稳定 .localhost URL。失败返回 null。
/// name 为 null 时注册主别名 `ai-api-monitor`（对外唯一入口 web）。
export function registerPortlessAlias(name: string | null, port: number): string | null {
  const alias = name ? `ai-api-monitor-${name}` : "ai-api-monitor";
  try {
    const r = spawnSync("portless", ["alias", alias, String(port)], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (r.status !== 0) return null;
    return `https://${alias}.localhost`;
  } catch {
    return null;
  }
}

/// 移除 portless 别名（shutdown 清理）。name 为 null 时移除主别名。
export function removePortlessAlias(name: string | null): void {
  const alias = name ? `ai-api-monitor-${name}` : "ai-api-monitor";
  try {
    spawnSync("portless", ["alias", "--remove", alias], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch {
    /* ignore */
  }
}

/// 前台交互：若 portless 已安装但代理未运行，询问用户是否自动启动。
/// 仅在 TTY 环境生效；非 TTY（如脚本）跳过询问，回退到纯端口模式。
/// 返回 true 表示 portless 已就绪（已运行或刚启动成功）。
export async function ensurePortlessRunningInteractive(): Promise<boolean> {
  if (!isPortlessInstalled()) return false;

  const status = getPortlessStatus();
  if (status.running) return true;

  // 非 TTY 无法输 sudo 密码，也不应卡住，回退纯端口模式。
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(
      "portless detected but proxy not running (non-TTY, skipping auto-start). " +
        "Run `portless proxy start` then restart to enable .localhost URLs.",
    );
    return false;
  }

  console.log(
    "\n  portless detected but the proxy is not running" +
      (status.proxyLine ? ` (${status.proxyLine})` : "") +
      ".",
  );

  const rl = readline.createInterface({ input, output });
  let answer = "";
  try {
    answer = await rl.question("  Start portless proxy now? [Y/n] ");
  } finally {
    rl.close();
  }
  const yes = answer.trim() === "" || /^[yY]/.test(answer.trim());
  if (!yes) {
    console.log("  Skipping portless. Using localhost ports.");
    return false;
  }

  // `portless proxy start` 在 443 上内部自动 sudo 提权，
  // 必须继承 stdio 让用户输密码。
  console.log("  Starting portless proxy (may prompt for sudo)…");
  const result = spawnSync("portless", ["proxy", "start"], {
    stdio: "inherit",
  });
  if (result.status !== 0) {
    console.log("  portless proxy start failed. Falling back to localhost ports.");
    return false;
  }

  // 再次校验代理确实就绪。
  const after = getPortlessStatus();
  if (!after.running) {
    console.log("  portless proxy start exited but proxy not responding yet. Falling back.");
    return false;
  }
  console.log("  portless proxy is up.");
  return true;
}
