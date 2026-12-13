import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub";

const { purgeUpstreamAccount } = await import("@/lib/purge-upstream-account");
const { UPDATE_CHANNEL_KEY, selectedUpdateChannel } = await import("@/lib/updater/channel");

const UPSTREAM = [
  "harbor.theme-session",
  "harbor.theme-session.p1",
  "harbor.theme-session.repaired.v2",
  "harbor.presence.status",
  "harbor.avatar-synced.p1",
  "harbor.sync.queue",
  "harbor.sync.revs",
  "harbor.sync.parked.p1",
];
const KEPT = ["harbor.settings", "harbor.trakt.session.v1.p1", "harbor.collections.v1"];

function seed(channel: string | null): void {
  localStorage.clear();
  for (const key of [...UPSTREAM, ...KEPT]) localStorage.setItem(key, "x");
  if (channel) localStorage.setItem(UPDATE_CHANNEL_KEY, channel);
}

test("removes upstream account keys and keeps unrelated ones", () => {
  seed(null);
  purgeUpstreamAccount();
  for (const key of UPSTREAM) assert.equal(localStorage.getItem(key), null, key);
  for (const key of KEPT) assert.equal(localStorage.getItem(key), "x", key);
});

test("moves an experimental update channel back to its normal channel", () => {
  seed(JSON.stringify({ channel: "experimental", normal: "beta" }));
  purgeUpstreamAccount();
  assert.equal(selectedUpdateChannel(), "beta");
  assert.deepEqual(JSON.parse(localStorage.getItem(UPDATE_CHANNEL_KEY) ?? "null"), {
    channel: "beta",
    normal: "beta",
  });
});

test("leaves a normal update channel untouched and is idempotent", () => {
  const stable = JSON.stringify({ channel: "stable", normal: "stable" });
  seed(stable);
  purgeUpstreamAccount();
  purgeUpstreamAccount();
  assert.equal(localStorage.getItem(UPDATE_CHANNEL_KEY), stable);
  for (const key of KEPT) assert.equal(localStorage.getItem(key), "x", key);
});
