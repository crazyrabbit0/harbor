# Move to Harbor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and test v0.9.252, the fork's last release, whose next update is Harbor itself.

**Architecture:** The app's updater gets Harbor's address and public key. On Windows a normal update goes through the existing installer handoff in its recoverable mode, on macOS and the AppImage through the Tauri updater. A backup is saved before either one installs.

**Tech Stack:** Tauri 2, React, TypeScript, Rust, Node test runner, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-29-move-to-harbor-design.md`

## Global Constraints

- The branch `feat/move-to-harbor` is not merged into `main` before a Harbor release contains #286, #287, #297, #299 and #300: every code push to `main` starts a release.
- Endpoint: `https://github.com/HarborCommunity/Harbor/releases/latest/download/latest.json`.
- Public key: the value of `plugins.updater.pubkey` in `community/beta-branch:src-tauri/tauri.conf.json` (it begins with `dW50cnVzdGVk` and ends with `NQWFYK`).
- Installers come only from `https://github.com/HarborCommunity/Harbor/releases/download/` and need a valid signature.
- `HARBOR_DATA_BASE`, `HARBOR_REPO_URL`, `scripts/updater-manifest.mjs` and the fork's signing secret stay as they are: v0.9.252 itself is still delivered to v0.9.251 by the fork's feed and key.
- Commits go through `commit.ps1`. Comments are single short lines. No comma before "and".
- Tests: `node --test --test-reporter=dot --experimental-loader ./scripts/node-test-loader.mjs <files>`. Typecheck: `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`.
- The real installer is never run on the owner's computer.

## Review Focus

1. A Windows install in a custom folder without `harbor-install.json`: Harbor lands in that same folder (tasks 2 and 7).
2. Harbor's feed has no file, no signature or another address for this system: nothing is installed and the card says so (tasks 2 and 3).
3. The backup cannot be written: nothing is installed and the card says why (task 3).
4. Harbor does not start, or a `.Harbor.harbor-transition` folder is left from an earlier try: the old version opens again and offers the manual download (tasks 3 and 7).
5. The feed changes between the check and the plan: the two versions differ, so nothing is offered until the next check (task 3).

---

### Task 1: Harbor's address and key

**Files:**
- Modify: `src-tauri/tauri.conf.json` (`plugins.updater`), `src/lib/config/endpoints.ts`
- Test: `tests/move-to-harbor-config.test.ts`

**Interfaces:**
- Produces: `HARBOR_UPSTREAM_RELEASES_URL: string` in `endpoints.ts` with the value `https://github.com/HarborCommunity/Harbor/releases`.

- [ ] **Step 1: Write the failing test** "the updater asks Harbor and trusts Harbor's key". It asserts that `endpoints` equals `[HARBOR_UPSTREAM_RELEASES_URL + "/latest/download/latest.json"]`, that the decoded public key contains `567EC7055C68DEE6` and that `HARBOR_DATA_BASE` still contains `crazyrabbit0/harbor/main/data`.
- [ ] **Step 2: Run it.** Expected: FAIL, `HARBOR_UPSTREAM_RELEASES_URL` is undefined.
- [ ] **Step 3: Change** the two values in `tauri.conf.json` and add the constant.
- [ ] **Step 4: Run it with `tests/updater-manifest.test.mjs`.** Expected: PASS. The manifest test proves that the fork's own feed is unchanged.
- [ ] **Step 5: Commit** `feat(updater): take updates from Harbor`.

### Task 2: A plan for Harbor's Windows installer

**Files:**
- Modify: `src/lib/updater/handoff.ts` (`readHandoffPlan`)
- Test: `tests/move-to-harbor-plan.test.ts`

**Interfaces:**
- Consumes: `HARBOR_UPSTREAM_RELEASES_URL`.
- Produces: `readHandoffPlan(init?: RequestInit): Promise<HandoffPlan | null>`, whose plans always have `verifiable: true` and `recoveryProtocol: 1`.

- [ ] **Step 1: Write the failing tests** with a stand-in for `invoke`, `safeFetch` and `getVersion` ("0.9.252"):
  - an install with `managed: false` and Harbor's real 1.1.0 manifest gives a plan with version `1.1.0`, `payloadVersion` 1001000 and `recoveryProtocol` 1
  - `supported: false` gives `null`
  - an entry without a signature, with an address outside `HARBOR_UPSTREAM_RELEASES_URL/download/` or with `payloadVersion` 9252 gives `null`
- [ ] **Step 2: Run them.** Expected: the first one FAILS because `managed` is required today.
- [ ] **Step 3: Implement.** Drop the `managed` condition, read the manifest from Harbor and refuse the entries above. The Rust side needs no change: `handoff_launch` writes the missing marker for a recoverable plan and passes the running folder as `--target-dir`.
- [ ] **Step 4: Run them with `tests/updater-experimental.test.ts`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(updater): plan the move with Harbor's installer`.

### Task 3: Check, back up and install

**Files:**
- Modify: `src/lib/updater/use-update.ts` (`checkForUpdate`, `installUpdate`, `openManualDownload`, `openHandoffDownload`)
- Test: `tests/move-to-harbor-update.test.ts`, on the harness in `tests/updater-experimental.test.ts`

**Interfaces:**
- Consumes: `readHandoffPlan` and `HARBOR_UPSTREAM_RELEASES_URL`.

- [ ] **Step 1: Write the failing tests:**
  - on Windows a found update has `handoff` set and `installUpdate` calls `handoff_save_backup` before `handoff_launch`
  - on Windows without a plan, or with a plan of another version, the status is `error` and the Tauri installer never runs
  - on macOS and the AppImage `handoff` is `null` and `handoff_save_backup` runs before `handle.install`
  - when the backup fails, neither installer runs and the error is "Couldn't save the recovery backup. Free some storage and try again."
  - after a failed move (`harbor.update.pending` with `payloadVersion` 1001000 and a probe that reports 9252) the card shows the error and the manual download opens a Harbor address
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Call `readHandoffPlan` in the normal channel when the probe says `supported`, call `saveTransitionBackup` for every install and point both manual downloads at Harbor. The experimental channel stays as it is.
- [ ] **Step 4: Run them, `tests/updater-*.test.*` and the typecheck.** Expected: PASS and exit 0.
- [ ] **Step 5: Commit** `feat(updater): back up and move to Harbor`.

### Task 4: Tell people what happens

**Files:**
- Modify: `src/components/update/update-card.tsx`, the English source and the 15 locale folders in `src/lib/i18n/locales`
- Test: `tests/move-to-harbor-card.test.tsx`

- [ ] **Step 1: Write the failing test.** For `available`, `downloading` and `downloaded` in the normal channel the card shows this text, in the experimental channel it does not and every locale has its own translation:

> This version of Harbor is moving to the official Harbor. Your settings, logins and lists stay and a backup is saved first. The official Harbor uses its own servers for accounts, sync and reports.

- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Add the text** above the release notes with the `t()` pattern of the card and translate it.
- [ ] **Step 4: Run it and `node scripts/check-i18n.mjs`.** Expected: PASS and no new orphan.
- [ ] **Step 5: Commit** `feat(updater): explain the move in the update card`.

### Task 5: Manga logins out of backups

**Files:**
- Modify: `src/lib/backup.ts`
- Test: `tests/backup-manga-logins.test.ts`

- [ ] **Step 1: Write the failing tests** with the servers `http://anna:let-me-in@manga.example` and `http://open.example`:
  - a backup of the section "manga" holds the open server and nowhere the text `let-me-in`, neither in a value nor in a key such as `harbor.manga.langfilter.v1:<address>`
  - `harbor.manga.suwayomi.servers.v1` and `harbor.manga.suwayomi.active.v1` belong to the section "sessions"
  - a backup of all sections restores both servers with their logins
- [ ] **Step 2: Run them.** Expected: the first two FAIL.
- [ ] **Step 3: Implement,** following `isLoginUrl` and `leaveSignInsOut` in #297's `src/lib/backup.ts` (53b276320).
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `fix(backup): leave manga logins out unless sign-ins are chosen`.

### Task 6: Addons with broken resources

**Files:**
- Modify: `src/lib/addons.ts` and its readers `src/lib/addons-store/recommend.ts`, `src/lib/addons-store/store.ts`, `src/lib/auto-download/context.ts`, `src/lib/streams/addon-priority.ts`, `src/lib/streams/addons.ts`, `src/lib/subtitles/addon-source.ts`, `src/lib/subtitles/providers/addons.ts`, `src/views/addons/addon-detail.tsx`, `src/views/addons/addons-utils.ts`, `src/views/addons/install-modal.tsx`, `src/views/big-picture/use-bp-streams.ts`, `src/views/play-picker/stremio-layout.tsx`, `src/views/play-picker/use-addons.ts`
- Test: `tests/addon-broken-resources.test.ts`

**Interfaces:**
- Produces: `addonResources(manifest: Addon["manifest"] | null | undefined): (string | { name: string; types?: string[]; idPrefixes?: string[] })[]`, which drops every entry that is neither a text nor an object with a text as `name`.

- [ ] **Step 1: Write the failing tests:** `resources` of `[null]`, `[123]`, `null`, `"stream"` and `[null, "stream"]` go through `addonAccepts`, `addonResources` and the stream request without an exception and the last one still counts as a stream addon.
- [ ] **Step 2: Run them.** Expected: FAIL with "Cannot read properties of null".
- [ ] **Step 3: Implement `addonResources`** and use it in every reader above. `git grep -n "\.resources ??" src` must then show only the helper.
- [ ] **Step 4: Run them, the addon and picker tests and the typecheck.** Expected: PASS and exit 0.
- [ ] **Step 5: Commit** `fix(addons): survive a broken resources list`.

### Task 7: Try the real move

**Files:**
- Create: `.github/workflows/move-test.yml` (trigger: push to `feat/move-to-harbor`; removed again before the merge), `scripts/move-test.mjs`

- [ ] **Step 1: Write the Windows job.** It builds the branch with `HARBOR_CAPSTAN_OPTIONAL=1`, installs it silently into `C:\Harbor Test\Harbor`, opens it with a debugging port and fills in made-up settings, a login, a watchlist and a manga server through the page. It then presses the card's own buttons.
- [ ] **Step 2: Check the result:** `harbor.exe` in that folder has Harbor's version, no second `harbor.exe` exists under `%LOCALAPPDATA%\Harbor`, one uninstall entry is left, `update-recovery\*\profile.harbx` exists and Harbor's page reads each made-up value.
- [ ] **Step 3: Check the way back.** A second run stops Harbor before it confirms its start. After the installer's 90 seconds the folder holds 0.9.252 again, it starts and its card shows the error.
- [ ] **Step 4: Write the macOS and Linux jobs** with the same data check for the replaced app and AppImage. If a machine cannot show the window, record that as not tested.
- [ ] **Step 5: Push the branch, wait for the run and fix what it finds.** Expected: every check passes. The branch push starts no release.
- [ ] **Step 6: Check real data on the owner's computer.** Copy the JSON files of `%APPDATA%\app.harbor` to the temp folder, load them with Harbor's own storage modules in Node and print only the names and counts of keys that are kept, changed or lost. Delete the copy afterwards.

### Task 8: Documents, review and hold

**Files:**
- Modify: `README.md`, `docs/SUNSET.md`, `AGENTS.md`, `flatpak/site.harbor.Harbor.metainfo.xml`
- Delete: `.github/workflows/move-test.yml`, `scripts/move-test.mjs`

- [ ] **Step 1: Write the texts.** The README starts with the move, links Harbor's releases and says that `.deb` and Flatpak users install Harbor by hand. `AGENTS.md` describes the new updater address and that the repository's `data/` folder must stay online.
- [ ] **Step 2: Remove the test workflow and its script.**
- [ ] **Step 3: Run the full suite, the typecheck, the formatter and the React compiler check.** Expected: no failure.
- [ ] **Step 4: Run the three review passes** of `code-review-checks/pre-pr.md`, fix the findings and repeat the pass that found the most.
- [ ] **Step 5: Commit** `docs: say that the fork moves to Harbor` and hold the branch.

## After a Harbor release has the five PRs

- [ ] Run task 7 again against that release, then merge the branch and check v0.9.252 and its files.
- [ ] Turn off the release and WinGet workflows once WinGet has v0.9.252.
- [ ] Show the owner a draft answer for each open issue.
- [ ] Archive the repository after the owner's OK.
