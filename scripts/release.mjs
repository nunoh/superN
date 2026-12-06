// One-command release: bump, changelog, verify, commit, tag, sign, push,
// publish a GitHub release, add it to updates.json, push, install.
//
//   pnpm run release           → patch
//   pnpm run release minor     → 0.11.0 → 0.12.0
//   pnpm run release 1.0.0     → explicit version
//
// SuperN is an unlisted AMO add-on that updates itself: manifest.json points
// Firefox at updates.json on main, and every entry there links to the signed
// .xpi attached to that version's GitHub release as supern.xpi.
//
// The Infisical domain is deliberately not hardcoded: this repository is
// public. Put INFISICAL_DOMAIN in .env (gitignored) or the environment. The
// Infisical CLI prompts for a login itself when the session has expired.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const ENV = process.env.INFISICAL_ENV || "prod";
const CHANNEL = process.env.AMO_CHANNEL || "unlisted";
const REPO = "nunoh/superN";
const BRANCH = "main";
const ADDON_ID = "supern@nh.local";
const ASSET = "supern.xpi";

function die(message) {
  console.error("release: " + message);
  process.exit(1);
}

function run(command, args, { capture = false } = {}) {
  const result = spawnSync(command, args, {
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
  });
  if (result.error) die(result.error.message);
  if (result.status !== 0) die(`${command} ${args.join(" ")} failed`);
  return capture ? result.stdout.trim() : "";
}

// .env is gitignored, so it is where machine-specific release config lives.
function loadDotEnv() {
  if (!existsSync(".env")) return;
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const match = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/i.exec(line);
    if (!match) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, "");
    if (!(match[1] in process.env)) process.env[match[1]] = value;
  }
}

function nextVersion(current, bump) {
  if (/^\d+\.\d+\.\d+$/.test(bump)) return bump;
  const [major, minor, patch] = current.split(".").map(Number);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  return die(`unknown bump "${bump}" — use patch, minor, major, or x.y.z`);
}

// Rewrite the version string in place rather than reformatting the JSON, so
// the diff stays one line per file. manifest.json in particular does not
// survive a JSON round-trip unchanged.
function setVersion(path, version) {
  const text = readFileSync(path, "utf8");
  const next = text.replace(/"version": "\d+\.\d+\.\d+"/, `"version": "${version}"`);
  if (next === text) die(`no version field found in ${path}`);
  writeFileSync(path, next);
}

// web-ext sign writes <hash>-<version>.xpi; supern.xpi is the unsigned build.
function signedXpi(version) {
  const dir = "web-ext-artifacts";
  const found = readdirSync(dir)
    .filter((name) => name !== ASSET && name.endsWith(`-${version}.xpi`))
    .map((name) => ({ path: join(dir, name), mtimeMs: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  if (!found) die(`no signed .xpi for ${version} in ${dir}/`);
  return found.path;
}

// The notes under '## Unreleased', up to the next '## ' heading.
function unreleasedNotes(changelog) {
  const body = changelog.slice(changelog.indexOf("## Unreleased") + "## Unreleased".length);
  const end = body.search(/^## /m);
  return (end === -1 ? body : body.slice(0, end)).trim();
}

loadDotEnv();

if (CHANNEL === "listed") {
  die("AMO_CHANNEL=listed is not supported. manifest.json has an update_url\n" +
      "        for self-hosted updates, and AMO rejects listed uploads with one.");
}

const domain = process.env.INFISICAL_DOMAIN;
if (!domain) {
  die("INFISICAL_DOMAIN is not set. Add it to .env, e.g.\n" +
      "  echo 'INFISICAL_DOMAIN=https://infisical.example' >> .env");
}

if (run("git", ["branch", "--show-current"], { capture: true }) !== BRANCH) {
  die(`releases go out from ${BRANCH}, because updates.json is read from there`);
}

// Check before anything is committed, so a missing login fails early.
run("gh", ["auth", "status"], { capture: true });

if (run("git", ["status", "--porcelain"], { capture: true })) {
  die("working tree is dirty — commit or stash first, so the release ships\n" +
      "        exactly what is committed");
}

const changelog = readFileSync("CHANGELOG.md", "utf8");
if (!changelog.includes("## Unreleased")) {
  die("CHANGELOG.md has no '## Unreleased' section. Write the release notes\n" +
      "        under that heading first; this script stamps it with the version.");
}

const notes = unreleasedNotes(changelog);
if (!notes) die("the '## Unreleased' section in CHANGELOG.md is empty");

const current = JSON.parse(readFileSync("package.json", "utf8")).version;
const version = nextVersion(current, process.argv[2] || "patch");
const today = new Date().toISOString().slice(0, 10);

console.log(`\n→ ${current} → ${version} (${CHANNEL})\n`);

setVersion("package.json", version);
setVersion("manifest.json", version);
writeFileSync(
  "CHANGELOG.md",
  changelog.replace("## Unreleased", `## ${today} (v${version})`)
);

run("pnpm", ["run", "verify"]);
run("git", ["add", "package.json", "manifest.json", "CHANGELOG.md"]);
run("git", ["commit", "-m", `chore(release): bump version to ${version}`]);
run("git", ["tag", `v${version}`]);

// stdio is inherited, so the Infisical CLI can run its own login flow here.
run("infisical", [
  "run", `--domain=${domain}`, `--env=${ENV}`, "--path=/", "--silent",
  "--", "pnpm", "run", "sign:unlisted",
]);

const signed = signedXpi(version);
run("git", ["push", "origin", BRANCH, `v${version}`]);

// GitHub names the asset after the file, so upload a copy named supern.xpi.
const staging = mkdtempSync(join(tmpdir(), "supern-release-"));
const asset = join(staging, ASSET);
copyFileSync(signed, asset);
const notesFile = join(staging, "notes.md");
writeFileSync(notesFile, notes + "\n");
run("gh", [
  "release", "create", `v${version}`, asset,
  "--repo", REPO, "--verify-tag", "--title", `v${version}`, "--notes-file", notesFile,
]);

// The release must exist before updates.json points Firefox at it.
const updates = JSON.parse(readFileSync("updates.json", "utf8"));
updates.addons[ADDON_ID].updates.push({
  version,
  update_link: `https://github.com/${REPO}/releases/download/v${version}/${ASSET}`,
  update_hash: "sha256:" + createHash("sha256").update(readFileSync(signed)).digest("hex"),
});
writeFileSync("updates.json", JSON.stringify(updates, null, 2) + "\n");
run("git", ["add", "updates.json"]);
run("git", ["commit", "-m", `chore(release): publish v${version} in updates.json`]);
run("git", ["push", "origin", BRANCH]);

run("pnpm", ["run", "install-ext"]);

console.log(`\n✓ v${version} signed, released on GitHub, and published in updates.json.\n`);
