// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { updaterHarness } from "./helpers/updater-harness.ts";

const RELEASES = "https://github.com/HarborCommunity/Harbor/releases";
const NO_BACKUP = "Couldn't save the recovery backup. Free some storage and try again.";
const NO_INSTALLER = "Harbor's installer couldn't be verified. Try again later.";
const PENDING = "harbor.update.pending";

// The version that the harness finds with the Tauri updater.
const plan = {
  version: "0.9.123",
  notes: null,
  url: `${RELEASES}/download/v1.1.0-beta/harbor-shipyard-v1.1.0-beta-windows.exe`,
  signature: "signed-by-harbor",
  size: 2048,
  payloadVersion: 1001000,
  verifiable: true,
  recoveryProtocol: 1 as const,
};

const others = ["darwin-aarch64", "linux-x86_64", "linux-aarch64"];

function windows() {
  const h = updaterHarness({ managed: false });
  h.config.plan = plan;
  return h;
}

test("on Windows a found update installs through Harbor's installer, after a backup", async () => {
  const h = windows();
  await h.updater.checkForUpdate();
  assert.equal(h.updater.useUpdate().status, "available");
  assert.deepEqual(h.updater.useUpdate().handoff, plan);
  assert.equal(h.updater.useUpdate().panelOpen, true);
  assert.equal(h.calls.close, 1, "the update that Tauri found is let go");
  await h.updater.downloadUpdate();
  await h.updater.installUpdate();
  assert.deepEqual(h.calls.order, ["backup", "launch"]);
  assert.equal(h.calls.download, 0);
  const pending = JSON.parse(h.localStorage.getItem(PENDING)!);
  assert.equal(pending.payloadVersion, 1001000);
  assert.equal(pending.recoverable, true);
});

test("on Windows nothing is offered without a plan for the found version", async () => {
  for (const missing of [null, { ...plan, version: "0.9.124" }]) {
    const h = windows();
    h.config.plan = missing;
    await h.updater.checkForUpdate(true);
    assert.equal(h.updater.useUpdate().status, "error");
    assert.equal(h.updater.useUpdate().error, NO_INSTALLER);
    await h.updater.downloadUpdate();
    await h.updater.installUpdate();
    assert.equal(h.calls.download + h.calls.stage, 0);
    assert.deepEqual(h.calls.order, []);
    assert.equal(h.calls.close, 1, "the update that Tauri found is let go");
  }
});

test("an unknown system is offered nothing", async () => {
  const h = windows();
  h.config.probeMissing = true;
  await h.updater.checkForUpdate();
  assert.equal(h.updater.useUpdate().status, "error");
  assert.equal(h.updater.useUpdate().handoff, null);
});

test("a check that ends after a channel change offers nothing", async () => {
  const h = windows();
  let release = () => {};
  h.config.nativeWait = new Promise((resolve) => (release = resolve));
  const check = h.updater.checkForUpdate();
  h.channel.writeUpdateChannel("beta");
  release();
  await check;
  assert.equal(h.updater.useUpdate().status, "idle");
  assert.equal(h.updater.useUpdate().handoff, null);
});

test("macOS and the AppImage are replaced in place, after a backup", async () => {
  for (const platform of others) {
    const h = updaterHarness({ platform, managed: false });
    await h.updater.checkForUpdate();
    assert.equal(h.updater.useUpdate().status, "available", platform);
    assert.equal(h.updater.useUpdate().handoff, null);
    await h.updater.downloadUpdate();
    await h.updater.installUpdate();
    assert.deepEqual(h.calls.order, ["backup", "install"], platform);
    assert.equal(h.calls.relaunch, 1);
  }
});

test("without a backup nothing is installed and the card says why", async () => {
  for (const platform of ["windows-x86_64", ...others]) {
    const h = updaterHarness({ platform, managed: false });
    if (platform.startsWith("windows")) h.config.plan = plan;
    h.config.backupFailure = true;
    await h.updater.checkForUpdate();
    await h.updater.downloadUpdate();
    h.updater.closeUpdatePanel();
    await h.updater.installUpdate();
    const state = h.updater.useUpdate();
    assert.deepEqual(h.calls.order, ["backup"], platform);
    assert.deepEqual([state.status, state.error, state.panelOpen], ["error", NO_BACKUP, true]);
    assert.equal(h.localStorage.getItem(PENDING), null, "no failed install is reported later");
  }
});

test("a channel change during the backup installs nothing", async () => {
  for (const platform of ["windows-x86_64", "darwin-aarch64"]) {
    const h = updaterHarness({ platform, managed: false });
    if (platform.startsWith("windows")) h.config.plan = plan;
    await h.updater.checkForUpdate();
    await h.updater.downloadUpdate();
    h.config.installPreparation = () => h.channel.writeUpdateChannel("beta");
    await h.updater.installUpdate();
    assert.deepEqual(h.calls.order, ["backup"], platform);
    assert.equal(h.updater.useUpdate().status, "idle");
    assert.equal(h.localStorage.getItem(PENDING), null);
  }
});

test("a move that did not finish shows the error and offers Harbor's own download", async () => {
  for (const found of [plan, null]) {
    const h = windows();
    h.config.plan = found;
    h.config.status = 503;
    h.localStorage.setItem(
      PENDING,
      JSON.stringify({
        handoff: true,
        recoverable: true,
        version: "1.1.0",
        payloadVersion: 1001000,
      }),
    );
    h.updater.startUpdateWatcher();
    for (let i = 0; i < 30 && h.updater.useUpdate().status !== "error"; i++)
      await Promise.resolve();
    const state = h.updater.useUpdate();
    assert.deepEqual([state.status, state.installFailed, state.panelOpen], ["error", true, true]);
    // The card picks the button's action in the same way.
    await (state.handoff ? h.updater.openHandoffDownload() : h.updater.openManualDownload());
    assert.deepEqual(h.calls.manualUrls, [found ? plan.url : RELEASES]);
  }
});

test("the manual download reads Harbor's release and opens its file for this system", async () => {
  const h = updaterHarness({ platform: "darwin-aarch64" });
  await h.updater.openManualDownload();
  assert.deepEqual(h.calls.fetchUrls, [`${RELEASES}/latest/download/latest.json`]);
  assert.deepEqual(h.calls.manualUrls, ["https://example.test/0.9.123/Harbor.dmg"]);
});
