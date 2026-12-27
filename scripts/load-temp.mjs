// Load this working tree as a temporary add-on in the running Firefox, the
// same as about:debugging → This Firefox → Load Temporary Add-on…, driven by
// macOS UI scripting. Unlike dev:default it needs no debugger server, so
// Firefox shows no remote-control banner and does not restart. The add-on
// stays until Firefox quits; run this again to load new changes.
//
// The terminal needs Accessibility permission (System Settings → Privacy &
// Security → Accessibility). Do not type while it runs: it sends keystrokes.
//
// Each Firefox profile is a separate process with the same app name, so this
// targets one process by pid: the one focused last. `--which` only prints it.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";

if (process.platform !== "darwin") {
  console.error("load-temp: macOS only. Use about:debugging → Load Temporary Add-on.");
  process.exit(1);
}
const manifest = resolve(import.meta.dirname, "..", "manifest.json");
if (!existsSync(manifest)) process.exit(1);
const app = process.env.FIREFOX_APP || "Firefox";

const osa = script => spawnSync("osascript", ["-"], { input: script, encoding: "utf8" });
const delay = ms => new Promise(r => setTimeout(r, ms));

// lsappinfo lists the visible apps from front to back.
function lastFocusedPid() {
  const ls = (...args) => spawnSync("lsappinfo", args, { encoding: "utf8" }).stdout || "";
  for (const [, asn, name] of ls("visibleProcessList").matchAll(/(ASN:0x[0-9a-f]+-0x[0-9a-f]+)-"([^"]*)"/gi)) {
    if (name.replaceAll("_", " ") !== app) continue;
    const pid = ls("info", "-only", "pid", asn).match(/pid"?\s*=\s*(\d+)/)?.[1];
    if (pid) return pid;
  }
  return null;
}

const pid = lastFocusedPid();
if (!pid) {
  console.error(`load-temp: no open ${app} window found. Open ${app} and try again.`);
  process.exit(1);
}
console.log(`Using ${app} process ${pid} (focused last).`);
if (process.argv.includes("--which")) process.exit(0);

// Bring that process to the front, and stop if a different app gets the keys.
const focus = `
tell application "System Events"
  set frontmost of (first process whose unix id is ${pid}) to true
  delay 0.4
  if unix id of (first process whose frontmost is true) is not ${pid} then error "${app} did not come to the front."
end tell`;

function fail(result) {
  console.error(result.stderr.trim());
  console.error("load-temp: allow your terminal in System Settings → Privacy & Security → Accessibility.");
  process.exit(1);
}

const opened = osa(`${focus}
tell application "System Events"
  keystroke "t" using command down
  delay 0.6
  keystroke "l" using command down
  delay 0.2
  keystroke "about:debugging#/runtime/this-firefox"
  key code 36
end tell`);
if (opened.status !== 0) fail(opened);
await delay(2000);

// Find the button text, then Tab/Shift+Tab: focus navigation starts at the
// found text, so this lands on the button itself. Space presses it.
const press = osa(`${focus}
tell application "System Events"
  keystroke "f" using command down
  delay 0.3
  keystroke "a" using command down
  keystroke "Load Temporary Add-on"
  delay 0.4
  key code 53
  delay 0.3
  key code 48
  delay 0.2
  key code 48 using shift down
  delay 0.2
  key code 49
end tell`);
if (press.status !== 0) fail(press);

// The file dialog runs in macOS's open-panel service, which Accessibility
// does not expose, so wait a fixed time instead of checking for it. If it did
// not open, the keystrokes below only reach the about:debugging page.
await delay(1500);
const chosen = osa(`${focus}
tell application "System Events"
  keystroke "g" using {command down, shift down}
  delay 0.6
  keystroke ${JSON.stringify(manifest)}
  delay 0.4
  key code 36
  delay 0.6
  key code 36
  delay 1.5
  keystroke "w" using command down
end tell`);
if (chosen.status !== 0) fail(chosen);
console.log(`Sent the load of ${manifest}. Check Temporary Extensions in about:debugging if unsure.\nReload open tabs that use content scripts.`);
