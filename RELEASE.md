# Release checklist

## Firefox: unlisted, self-hosted updates

SuperN for Firefox is an unlisted AMO add-on. AMO signs it but does not list
or host it. `browser_specific_settings.gecko.update_url` in `manifest.json`
points at `updates.json` on `main`, and each release is a GitHub release with
the signed file attached as `supern.xpi`. Users install from
<https://github.com/nunoh/superN/releases/latest/download/supern.xpi>.

Run `pnpm run release [patch|minor|major|x.y.z]` from a clean `main`, with
`gh` logged in and `SOPS_SECRETS_FILE` in `.env`. It:

1. bumps the version in `manifest.json` and `package.json`, and stamps the
   `## Unreleased` CHANGELOG section;
2. runs `pnpm run verify`;
3. commits and tags `v<version>`;
4. signs the unlisted build with the AMO keys from SOPS (`pnpm run sign:unlisted`);
5. pushes the commit and the tag;
6. creates the GitHub release `v<version>` with the signed `.xpi` as
   `supern.xpi` and the CHANGELOG section as notes;
7. adds the version, download link, and sha256 hash to `updates.json`, then
   commits `chore(release): publish v<version> in updates.json` and pushes;
8. installs the signed `.xpi` locally.

The GitHub release must exist before `updates.json` points at it. If a step
fails after the push, finish the remaining steps by hand in the same order.
Listed AMO releases (`pnpm run sign`) are not used: AMO rejects listed uploads
that have an `update_url`.

## Store listings (Chrome Web Store)

SuperN is a single, local browser-productivity toolkit. A store listing must
name every page-modifying feature: time blocks, tab actions, snoozing, Google
result navigation, video controls, configured monochrome favicons, and the
x.com doomscroll meter. Do not describe it as only a time blocker.

## Privacy and permissions

Link the public store listing to the repository's `PRIVACY.md`. Complete the
Chrome Web Store data-use form truthfully: SuperN does not transmit user data
to the developer or analytics services. Its optional Zero connection sends
counts and timestamps to the user-owned dashboard at the address the user
enters, after explicit consent. Pending snooze URLs/titles, settings, and
usage totals are stored locally only. Private-window activity is not persisted.

The listing's permission justification should say:

- **Site access** — applies the user-facing time block, video controls,
  favicon conversion, Google navigation, and configured site-specific tools.
- **Storage** — stores settings, daily local usage totals, and pending snoozes.
- **Context menus and alarms** — lets users snooze a tab and reopen it later.
- **Web navigation** — distinguishes one external link navigation for the
  time-block bypass; it does not record browsing history.
- **Scripting** — injects a small stylesheet into the page embedded in the
  new tab, so its text cannot be selected outside form fields. Also registers
  the optional Zero content scripts only after the user enters their own Zero
  dashboard address.

## Before upload

1. Set the same release version in `manifest.json` and `package.json`; update
   `CHANGELOG.md`.
2. Run `pnpm run build` and `pnpm run package:chrome`.
3. Run `pnpm dlx web-ext lint` with the same ignore list as `pnpm run build`.
4. Load `manifest.json` temporarily in Firefox. Load `dist/chrome/` unpacked
   in Chrome, then test the packaged `dist/supern-chrome.zip` in the Store's
   upload flow.
5. For Firefox, run `pnpm run release` (see above). Do not use the listed
   `pnpm run sign`.

## Manual smoke tests

- Edit, remove, and add a time-block rule while its site is open; the page
  reloads and applies the new rule. Test overlapping parent/subdomain rules.
- In two windows, accumulate usage on two different blocked domains and verify
  both totals remain after a reload. Check the 4am reset boundary if practical.
- Follow an external link to a blocked site (one navigation bypasses); reload
  it and it blocks again. Internal links must not bypass.
- With x.com blocked, paste an x.com status URL into the address bar: it opens.
  Clicking a reply, Home, or Back to the feed must return to the block screen;
  opening the post's photo must not. Typing `x.com` still blocks.
- Snooze, cancel, and wake a normal tab. Repeat around a browser restart. Try
  snoozing in a private window and verify no item is saved.
- Hover a video: `S`, `D`, `Z`, `X`, `R`, `V`, and `F` affect only that video.
  Confirm ordinary typing on pages with background video is unaffected.
- Add and remove a favicon host. Confirm ordinary icons work and oversized or
  invalid favicon responses leave the original icon intact.
- Trigger the x.com meter; verify focus returns after dismissal and no meter
  appears on a time-block screen.

- Zero: with no dashboard address set, confirm no Zero requests or alarms. Set the address, grant optional count sharing, connect from Zero, reload Gmail Inbox, verify its total and tab count, then disconnect. Unknown/closed/offline views must not become zero.
