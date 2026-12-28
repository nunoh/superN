# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

SuperN is a personal, Firefox-first **Firefox and Chromium** extension (Manifest
V3) that replaces a handful of single-purpose add-ons with one minimal codebase.
Firefox uses the Promise-based `browser.*` WebExtension APIs directly; the
Chromium package includes a small compatibility shim. See `SPEC.md` for the
feature/replacement table and default keybindings; `CHANGELOG.md` tracks
releases.

## Commands

There is no compile step, linter, or test suite — source files ship as-is.
`web-ext` only packages and signs. All commands run via pnpm:

- `pnpm run build` — package an unsigned `.xpi` into `web-ext-artifacts/`.
- `pnpm run sign:unlisted` — sign an unlisted AMO build (needs `AMO_JWT_ISSUER` / `AMO_JWT_SECRET`).
- `pnpm run sign` — sign a listed AMO release. Not used: the add-on is unlisted
  and self-hosts updates, and AMO rejects listed uploads with an `update_url`.
- `pnpm run install-local` — build, then open the newest **signed** `.xpi` in
  Firefox. It cannot carry uncommitted changes into release-channel Firefox,
  which refuses unsigned add-ons: the install prompt appears, the old signed
  build is reinstalled, and the options page shows a fresh "loaded" timestamp,
  so a stale install looks exactly like a successful one. The script warns when
  the local build is newer. `pnpm run install-local:unsigned` forces the local
  build (only useful in Developer Edition / Nightly).
- `pnpm run release [patch|minor|major|x.y.z]` — the whole release in one
  command: bumps the version in `manifest.json` / `package.json`,
  stamps the `## Unreleased` CHANGELOG section with the
  version and date, verifies, commits, tags, signs (unlisted) with the AMO keys from SOPS,
  pushes, creates a GitHub release with the signed file as `supern.xpi`, adds
  the version to `updates.json`, commits and pushes that, then installs the
  signed `.xpi`. Firefox reads `updates.json` on `main` (the manifest's
  `update_url`) to update itself. Refuses to run off `main`, on a dirty tree,
  without a `gh` login, or without an `## Unreleased` section. Needs `SOPS_SECRETS_FILE` in the gitignored `.env`:
  the path of the encrypted keys file, kept out of this public repo on purpose.
- `pnpm run build:chrome` — build the unpacked Chromium extension in `dist/chrome/`.
- `pnpm run package:chrome` — build an uploadable Chrome Web Store ZIP in `dist/`.
- `pnpm run verify` — build both packages and run the Firefox manifest lint.
- `pnpm run dev` — **the way to test uncommitted changes.** Runs the extension in
  a persistent dev profile (`.dev-profile/`, gitignored) and reloads it on every
  save. The profile persists, so a YouTube login or extension settings survive
  between runs. `about:debugging` -> "Load Temporary Add-on" -> `manifest.json`
  is the alternative when the change must be tested in the real profile; it
  lasts until the next restart.
- `pnpm run dev:default` — temporarily load the working tree in the actual
  `default-release` Firefox profile and reload on save. Requires one-time
  debugger setup (see README or `pnpm run dev:default --help`) and launching
  Firefox through this script after quitting a normally started instance.
  Ctrl-C leaves Firefox open; a normal Firefox restart restores the signed
  extension. Does not use web-ext's development-profile preference setup.

For iterating on code, prefer the in-browser **dev-reload** hotkey
(`Ctrl+Shift+R` on Mac) over rebuilding: it calls `runtime.reload()` and
re-injects content scripts into open blocklisted tabs (see `background.js`).

## Architecture

Each feature is **fully self-contained** — there is no shared module layer and
no bundler, because MV3 content scripts can't `import`. Every content script is
an IIFE that duplicates the small helpers it needs (e.g. `hostMatches`,
`usageDayStr` appear in several files). Don't try to DRY these into a shared
file; matching the existing per-file duplication is the convention here.

The two coordination channels between otherwise-independent features are:

1. **`browser.storage.local`** — the single source of truth for all state.
   Every context (background, content scripts, options page) reads/writes it and
   listens via `browser.storage.onChanged` to stay in sync. Key shapes:
   - `blocklist` — `[{ domain, enabled?, minutes?, blockWindow?: {start,end,weekdaysOnly?}, mode?: "hard"|"soft" }]`
     (`weekdaysOnly` scopes only the window to Mon–Fri; the `minutes` budget still applies every day)
   - `usage` / `resetDate` — per-domain seconds used today; reset at **4am local** (`usageDayStr`)
   - `snoozed` — `[{ id, url, title, wakeAt }]`, mirrored by `browser.alarms` named `snooze-<id>`
   - `monoFavicons` — host allowlist for grayscale favicons
   - `preferredSpeed` — video-speed "preferred rate" toggle target
   - `__supern_loaded_at` / `__supern_dev_reload_pending` — background-page lifecycle stamps

2. **DOM IDs/classes**, all prefixed `__supern_*` to avoid clashing with host
   pages (e.g. `#__supern_timer__`, `#__supern_doom__`, `.__supern_speed__`).
   The doomscroll meter positions itself relative to the timer overlay by
   reading `#__supern_timer__`'s bounding box.

### Where each feature lives

- `background.js` — the only extension background context. Sections (clearly commented):
  link-click bypass (via `webNavigation` transition types, since `referrer` is
  unreliable), snooze (menus + alarms, reconciled on startup), recent-tab jump
  (sorts by native `tab.lastAccessed` on demand — never keeps an in-memory queue,
  since the MV3 event page can be suspended), pin/move, and dev-reload.
- `content/timer.js` — the LeechBlock-style time-block. Ticks usage only while
  the tab is focused+visible, persists every ~5s, renders the countdown overlay,
  and swaps the whole page for a block screen (hard, or soft with a 10s-delayed
  "open anyway" button). Multi-tab safe via `storage.onChanged`.
- `content/video-speed.js` — overlay + page-level `S/D/Z/X/R/V` shortcuts on any
  `<video>`; includes "speed fightback" reapplying the rate when sites reset it.
- `content/doomscroll.js` — x.com scroll-speed meter that locks the page at 100%.
- `content/google-search.js` — `j/k` result navigation + `/` to focus search.
- `content/favicon.js` — canvas-grayscales favicons for allowlisted hosts.
- `content/keyboard-reclaim.js` — blocks specific sites (rtve.es) from hijacking
  `Cmd/Ctrl+digit` tab-switch shortcuts in the capture phase.
- `options/` — the settings page (also the action popup target); edits the
  storage keys above. Live-updates "used today" cells in place rather than
  re-rendering rows, to avoid clobbering a focused input mid-edit.

Content-script registration (match patterns, `run_at`, `all_frames`) and command
keybindings live in `manifest.json` — adding a feature means adding both the file
and its `content_scripts` / `commands` entry there.
The exception is Zero: `content/zero-bridge.js` and `content/zero-gmail.js` are
registered at runtime by `background.js` (`scripting.registerContentScripts`)
only while the user has set a dashboard address (`zeroOrigin` in storage).

## Conventions

- **No runtime dependencies.** `web-ext` is the only devDependency. Keep it that way.
- Vanilla JS, no transpile. Use `browser.*` (Promise-based), not `chrome.*`.
- Fail silently on transient WebExtension errors (`try { … } catch (_) {}`) —
  tabs close, pages navigate, the event page suspends; these are expected.
- Block screens / overlays are built with `document.createElement`, never
  `innerHTML` with page data.
- Git: Conventional Commits, no `Co-Authored-By` trailer (see global CLAUDE.md).
