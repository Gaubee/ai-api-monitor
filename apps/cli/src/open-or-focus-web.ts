/*
 * Open or focus the Web UI in the system browser.
 *
 * macOS: resolve the URL handler, then use the browser's AppleScript object
 * model to select an existing exact-URL tab (Safari/Chrome/Edge/Brave).
 * Windows: best-effort select the uniquely titled tab through UI Automation.
 * Other browsers/platforms fall back to the system URL opener.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

export interface CommandOutput {
  stdout: string;
  stderr: string;
}

export type CommandRunner = (command: string, args: readonly string[]) => Promise<CommandOutput>;

export interface OpenOrFocusOptions {
  platform?: NodeJS.Platform;
  run?: CommandRunner;
}

export interface OpenOrFocusResult {
  action: "focused" | "opened";
  platform: NodeJS.Platform;
  browser?: string;
  reason?: string;
}

const execFileAsync = promisify(execFile);

const defaultRunner: CommandRunner = async (command, args) => {
  const { stdout, stderr } = await execFileAsync(command, [...args], { encoding: "utf8" });
  return { stdout, stderr };
};

const MAC_HANDLER_SCRIPT = `
ObjC.import("AppKit");

function run(argv) {
  const url = $.NSURL.URLWithString(argv[0]);
  const appUrl = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(url);
  if (!appUrl) return "";
  const bundle = $.NSBundle.bundleWithURL(appUrl);
  return ObjC.unwrap(bundle.bundleIdentifier) || "";
}
`;

const MAC_BROWSER_APPS: Record<string, { name: string; family: "safari" | "chromium" }> = {
  "com.apple.Safari": { name: "Safari", family: "safari" },
  "com.google.Chrome": { name: "Google Chrome", family: "chromium" },
  "com.microsoft.edgemac": { name: "Microsoft Edge", family: "chromium" },
  "com.brave.Browser": { name: "Brave Browser", family: "chromium" },
};

function safariFocusScript(): string {
  return `
on run argv
  set wantedURL to item 1 of argv
  if application "Safari" is not running then return "NOT_RUNNING"
  tell application "Safari"
    repeat with w in windows
      repeat with t in tabs of w
        if (URL of t as text) is wantedURL then
          set current tab of w to t
          set visible of w to true
          set index of w to 1
          activate
          return "FOUND"
        end if
      end repeat
    end repeat
  end tell
  return "NOT_FOUND"
end run
`;
}

function chromiumFocusScript(appName: string): string {
  return `
on run argv
  set wantedURL to item 1 of argv
  if application "${appName}" is not running then return "NOT_RUNNING"
  tell application "${appName}"
    repeat with w in windows
      set tabCount to count of tabs of w
      repeat with i from 1 to tabCount
        if (URL of tab i of w as text) is wantedURL then
          set active tab index of w to i
          set minimized of w to false
          set visible of w to true
          set index of w to 1
          activate
          return "FOUND"
        end if
      end repeat
    end repeat
  end tell
  return "NOT_FOUND"
end run
`;
}

function powershellFocusScript(title: string): string {
  const titleBase64 = Buffer.from(title, "utf8").toString("base64");
  return `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${titleBase64}'))
$root = [Windows.Automation.AutomationElement]::RootElement
$tabCondition = New-Object Windows.Automation.AndCondition(
  (New-Object Windows.Automation.PropertyCondition(
    [Windows.Automation.AutomationElement]::ControlTypeProperty,
    [Windows.Automation.ControlType]::TabItem
  )),
  (New-Object Windows.Automation.PropertyCondition(
    [Windows.Automation.AutomationElement]::NameProperty,
    $title
  ))
)
$tabs = $root.FindAll([Windows.Automation.TreeScope]::Descendants, $tabCondition)
if ($tabs.Count -eq 0) { Write-Output 'NOT_FOUND'; exit 0 }
$tab = $tabs.Item(0)
$selection = $tab.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
$selection.Select()
$walker = [Windows.Automation.TreeWalker]::ControlViewWalker
$window = $tab
while ($null -ne $window -and $window.Current.ControlType -ne [Windows.Automation.ControlType]::Window) {
  $window = $walker.GetParent($window)
}
if ($null -ne $window) {
  try {
    $pattern = $window.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern)
    if ($pattern.Current.WindowVisualState -eq [Windows.Automation.WindowVisualState]::Minimized) {
      $pattern.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal)
    }
  } catch {}
  $window.SetFocus()
}
Write-Output 'FOUND'
`;
}

function encodePowerShell(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

function parseWebUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Unsupported Web UI protocol: ${url.protocol}`);
  }
  return url;
}

async function openOnPlatform(
  url: string,
  platform: NodeJS.Platform,
  run: CommandRunner,
): Promise<void> {
  if (platform === "darwin") {
    await run("/usr/bin/open", [url]);
    return;
  }
  if (platform === "win32") {
    await run("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
    return;
  }
  if (platform === "linux") {
    await run("xdg-open", [url]);
    return;
  }
  throw new Error(`Unsupported platform: ${platform}`);
}

async function focusMacTab(
  url: string,
  run: CommandRunner,
): Promise<{ focused: boolean; browser?: string; reason: string }> {
  let bundleId: string;
  try {
    const handler = await run("/usr/bin/osascript", [
      "-l",
      "JavaScript",
      "-e",
      MAC_HANDLER_SCRIPT,
      "--",
      url,
    ]);
    bundleId = handler.stdout.trim();
  } catch {
    return { focused: false, reason: "default-browser-resolution-failed" };
  }

  const browser = MAC_BROWSER_APPS[bundleId];
  if (!browser) {
    return { focused: false, browser: bundleId || undefined, reason: "browser-unsupported" };
  }

  const script =
    browser.family === "safari" ? safariFocusScript() : chromiumFocusScript(browser.name);
  try {
    const result = await run("/usr/bin/osascript", ["-e", script, "--", url]);
    const status = result.stdout.trim();
    return {
      focused: status === "FOUND",
      browser: bundleId,
      reason: status === "NOT_RUNNING" ? "browser-not-running" : "tab-not-found",
    };
  } catch {
    return { focused: false, browser: bundleId, reason: "browser-automation-failed" };
  }
}

async function focusWindowsTab(
  title: string,
  run: CommandRunner,
): Promise<{ focused: boolean; reason: string }> {
  try {
    const script = powershellFocusScript(title);
    const result = await run("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      encodePowerShell(script),
    ]);
    const status = result.stdout.trim();
    return {
      focused: status === "FOUND",
      reason: status === "FOUND" ? "focused" : "tab-not-found",
    };
  } catch {
    return { focused: false, reason: "ui-automation-failed" };
  }
}

/// Focus an existing Web UI tab where the platform/browser supports it.
/// Falls back to opening the URL with the system default handler.
export async function openOrFocusWeb(
  rawUrl: string,
  options: OpenOrFocusOptions = {},
): Promise<OpenOrFocusResult> {
  const url = parseWebUrl(rawUrl);
  const href = url.href;
  const platform = options.platform ?? process.platform;
  const run = options.run ?? defaultRunner;

  if (platform === "darwin") {
    const focused = await focusMacTab(href, run);
    if (focused.focused) {
      return { action: "focused", platform, browser: focused.browser };
    }
    await openOnPlatform(href, platform, run);
    return {
      action: "opened",
      platform,
      browser: focused.browser,
      reason: focused.reason,
    };
  }

  if (platform === "win32") {
    const title = `API Monitor [${url.host}]`;
    const focused = await focusWindowsTab(title, run);
    if (focused.focused) return { action: "focused", platform };
    await openOnPlatform(href, platform, run);
    return { action: "opened", platform, reason: focused.reason };
  }

  await openOnPlatform(href, platform, run);
  return { action: "opened", platform, reason: "tab-focus-unsupported" };
}
