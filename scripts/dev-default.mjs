import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, watch } from "node:fs";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WEB_EXT_VERSION } from "./web-ext-version.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The profile folder that Firefox opens by default (profiles.ini [Install…]
// Default=), or SUPERN_FIREFOX_PROFILE. A profile's display name can differ
// from its folder name, so never pass -P <name>.
function findProfile() {
  if (process.env.SUPERN_FIREFOX_PROFILE) return process.env.SUPERN_FIREFOX_PROFILE;
  const base = process.platform === "darwin"
    ? resolve(homedir(), "Library/Application Support/Firefox")
    : resolve(homedir(), ".mozilla/firefox");
  const ini = existsSync(resolve(base, "profiles.ini")) ? readFileSync(resolve(base, "profiles.ini"), "utf8") : "";
  const path = /^\[Install[^\]]*\][^[]*?^Default=(.+)$/m.exec(ini)?.[1].trim();
  if (!path) throw new Error(`No default Firefox profile in ${base}/profiles.ini. Set SUPERN_FIREFOX_PROFILE.`);
  return resolve(base, path);
}
const profile = findProfile();

// The debugger server needs these prefs. user.js applies them at startup;
// force-local keeps the server reachable only from this machine.
const DEBUG_PREFS = {
  "devtools.debugger.remote-enabled": true,
  "devtools.chrome.enabled": true,
  "devtools.debugger.force-local": true,
};
function ensureDebugPrefs() {
  const userJs = resolve(profile, "user.js");
  const current = existsSync(userJs) ? readFileSync(userJs, "utf8") : "";
  const missing = Object.entries(DEBUG_PREFS)
    .filter(([name]) => !current.includes(`user_pref("${name}"`))
    .map(([name, value]) => `user_pref("${name}", ${value});`);
  if (missing.length) appendFileSync(userJs, `${current && !current.endsWith("\n") ? "\n" : ""}// SuperN dev:default\n${missing.join("\n")}\n`);
}

// A Firefox started normally has no debugger server and locks the profile, so
// quit it (session restore brings the tabs back) before starting it again.
function firefoxRunning() {
  return spawnSync("pgrep", ["-x", process.platform === "darwin" ? "firefox" : "firefox-bin|firefox"]).status === 0;
}
async function quitFirefox() {
  if (!firefoxRunning()) return;
  console.log("Quitting Firefox to start it with the debugger…");
  if (process.platform === "darwin") spawnSync("osascript", ["-e", 'quit app "Firefox"']);
  else spawnSync("pkill", ["-TERM", "-x", "firefox"]);
  for (let i = 0; i < 100 && firefoxRunning(); i++) await new Promise(r => setTimeout(r, 200));
  if (firefoxRunning()) throw new Error("Firefox did not quit. Quit it and run this command again.");
}
const port = Number(process.env.SUPERN_DEBUG_PORT || 60123);
const setup = `pnpm run dev:default loads this working tree as a temporary add-on in
your everyday Firefox profile and reloads it on save, including manifest changes.

It sets the debugger prefs in the profile's user.js, quits a Firefox that was
started normally (session restore reopens your tabs), and starts Firefox with
a local debugger server on port ${port}. Accept Firefox's debugging prompt.

Ctrl-C stops watching and leaves Firefox open. The add-on is temporary:
after Firefox restarts normally, the installed signed version is restored.
Options: --once loads without watching; --attach only connects.
Env: SUPERN_FIREFOX_PROFILE (profile folder), SUPERN_DEBUG_PORT.
`;

if (process.argv.includes("--help")) {
  console.log(setup);
  process.exit(0);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("SUPERN_DEBUG_PORT must be a port number from 1 to 65535.");
  process.exit(1);
}

// Reuse the debugger client shipped with web-ext, fetched through `pnpm dlx`
// like scripts/web-ext.mjs (web-ext is not a dependency of this package).
// Do not use web-ext's profile setup: it changes many unrelated preferences.
function findWebExt() {
  try {
    return dirname(createRequire(import.meta.url).resolve("web-ext"));
  } catch (_) {}
  const found = spawnSync(
    "pnpm",
    ["dlx", `--package=web-ext@${WEB_EXT_VERSION}`, "sh", "-c", "command -v web-ext"],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const bin = found.stdout.trim().split("\n").pop();
  if (found.status !== 0 || !bin) {
    console.error(`Could not fetch web-ext@${WEB_EXT_VERSION} with pnpm dlx.`);
    process.exit(1);
  }
  // bin is node_modules/.bin/web-ext; the package sits next to .bin.
  return resolve(dirname(bin), "..", "web-ext");
}
const webExtRoot = findWebExt();
const { connect, connectWithMaxRetries } = await import(
  pathToFileURL(resolve(webExtRoot, "lib/firefox/remote.js")).href
);
let remote;
const watchers = [];
let timer;
let queue = Promise.resolve();
let stopping = false;

function stop() {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  remote?.disconnect();
}

try {
  try {
    remote = await connect(port);
    console.log(`Connected to Firefox's existing debugger on localhost:${port}.`);
  } catch (error) {
    if (error.code !== "ECONNREFUSED" || process.argv.includes("--attach")) {
      throw error;
    }
    ensureDebugPrefs();
    await quitFirefox();
    console.log(`Starting Firefox with profile ${profile}. Accept the debugging prompt.`);
    const binary = process.env.FIREFOX_BIN ||
      (process.platform === "darwin"
        ? "/Applications/Firefox.app/Contents/MacOS/firefox"
        : "firefox");
    const child = spawn(binary, [
      "-profile", profile, "-start-debugger-server", String(port),
    ], { detached: true, stdio: "ignore" });
    await new Promise((resolveSpawn, reject) => {
      child.once("spawn", resolveSpawn);
      child.once("error", reject);
    });
    child.unref();
    remote = await connectWithMaxRetries({ port, maxRetries: 100, retryInterval: 200 });
  }

  const install = async () => {
    const result = await remote.installTemporaryAddon(root, false);
    if (!result.addon?.id) throw new Error("Firefox did not return an add-on ID.");
    console.log(`Loaded local SuperN at ${new Date().toLocaleTimeString()}.`);
  };
  await install();
  if (process.argv.includes("--once")) {
    stop();
  } else {
    // Only watch shipped source paths, never the active Firefox profile.
    const rootFiles = new Set([
      "manifest.json", "background.js", "background-chrome.js", "browser-api.js",
    ]);
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Serialize installs when several files are saved together.
        queue = queue.then(install).catch(error => console.error(error.message));
      }, 300);
    };
    watchers.push(watch(root, (_, filename) => {
      if (filename && rootFiles.has(String(filename))) changed();
    }));
    for (const dir of ["content", "options", "newtab", "icons"]) {
      watchers.push(watch(resolve(root, dir), { recursive: true }, changed));
    }
    console.log("Watching local source. Ctrl-C stops watching; Firefox stays open.");
    remote.client.on("disconnect", () => { stop(); process.exit(0); });
    remote.client.on("end", () => { stop(); process.exit(0); });
    process.once("SIGINT", () => { stop(); process.exit(0); });
    process.once("SIGTERM", () => { stop(); process.exit(0); });
  }
} catch (error) {
  stop();
  console.error(`Could not load SuperN: ${error.message}\n\n${setup}`);
  process.exitCode = 1;
}
