// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { autoSyncHarness } from "./helpers/autosync-harness.ts";
import { flushPromises } from "./helpers/hook-harness.ts";
import { deferred } from "./helpers/mpv-bridge-harness.ts";

const apply = {
  decision: { decision: "apply", reason: "fixture", pCorrect: 1 },
  tiersRun: [],
  candidate: { kind: "affine", offsetSec: 2, ratio: 1 },
};

const settle = async () => {
  for (let i = 0; i < 10; i++) await flushPromises();
};

test("manual timing cancels background work without reverting the chosen delay", async () => {
  const pending = deferred<unknown>();
  const options: { outcome: unknown; drift: boolean } = { outcome: apply, drift: true };
  const h = autoSyncHarness(options);
  const track = { id: "1", lang: "en" };
  const view = (media = "a") => h.render(`https://media.test/${media}.mkv`, track);
  view();
  await settle();
  options.outcome = pending.promise;
  view().retry();
  await settle();
  view().suspendForManualTiming();
  assert.deepEqual(h.monitored(), []);
  pending.resolve({ ...apply, candidate: { ...apply.candidate, offsetSec: 6 } });
  await settle();
  assert.deepEqual(
    h.calls,
    ["track 1", "delay 2"],
    "late automatic work must not overwrite manual timing even on the same track",
  );
  assert.equal(view().status, "idle");

  options.outcome = apply;
  view("b");
  await settle();
  assert.equal(view("b").status, "synced", "the next media is checked again");
});
