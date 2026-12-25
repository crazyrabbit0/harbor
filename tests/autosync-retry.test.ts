// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { autoSyncHarness } from "./helpers/autosync-harness.ts";
import { flushPromises } from "./helpers/hook-harness.ts";
import { deferred } from "./helpers/mpv-bridge-harness.ts";

type Options = NonNullable<Parameters<typeof autoSyncHarness>[0]>;

const settle = async () => {
  for (let i = 0; i < 10; i++) await flushPromises();
};

function outcome(
  decision: "apply" | "offer" | "refuse",
  candidate: { offsetSec?: number; ratio?: number } | null = {},
  extra: Record<string, unknown> = {},
) {
  const { pCorrect = 1, ...rest } = extra;
  return {
    decision: { decision, reason: "fixture", pCorrect },
    tiersRun: [],
    candidate: candidate && { kind: "affine", offsetSec: 2, ratio: 1.04, ...candidate },
    ...rest,
  };
}

const good = outcome("apply");
const equal = outcome("apply", { offsetSec: 5 });
const worse = outcome("apply", { offsetSec: 7, ratio: 1 }, { pCorrect: 0.6 });
const delay = outcome("apply", { ratio: 1 });
const swap = outcome(
  "apply",
  { offsetSec: 0, ratio: 1 },
  { subSwap: { url: "os:file:1", format: "srt" } },
);

/** Mounts the hook on one media and track; `options` can change between checks. */
async function player(options: Options = {}) {
  const h = autoSyncHarness(options);
  const track = { id: "1", lang: "en" };
  const view = (selected: Parameters<typeof h.render>[1] = track) =>
    h.render("https://media.test/a.mkv", selected);
  const retry = async (next: unknown) => {
    options.outcome = next;
    view().retry();
    await settle();
    return view();
  };
  const deliver = async (next: unknown) => {
    h.deliver(next);
    await settle();
    return view();
  };
  view();
  await settle();
  return { ...h, view, retry, deliver };
}

test("Try again never replaces a better sync with a worse one", async () => {
  const p = await player({ outcome: good });
  assert.equal((await p.retry(worse)).status, "synced");
  assert.equal(p.added.length, 1);
  assert.deepEqual(p.calls.slice(-1), ["delay 0"], "the worse offset is never set");
});

test("Try again applies another result that is just as good", async () => {
  const p = await player({ outcome: good });
  assert.equal((await p.retry(equal)).status, "synced");
  assert.equal(p.added.length, 2);
});

test("a torrent result that came before is not applied again after Try again", async () => {
  const p = await player({ torrent: true });
  await p.deliver(good);
  assert.equal((await p.retry(worse)).status, "synced");
  assert.equal((await p.deliver(good)).status, "synced");
  assert.equal(p.added.length, 1);
});

test("a result that arrives while another is loading waits for it", async () => {
  for (const firstLoads of [true, false]) {
    const first = deferred<boolean>();
    let adds = 0;
    const p = await player({ torrent: true, add: () => (adds++ === 0 ? first.promise : true) });
    await p.deliver(outcome("apply", {}, { pCorrect: 0.5 }));
    await p.deliver(good);
    assert.equal(p.added.length, 1);
    first.resolve(firstLoads);
    await settle();
    assert.equal(p.view().status, "synced", `the first one loads: ${firstLoads}`);
    assert.equal(p.added.length, 2);
    await p.deliver(good);
    assert.equal(p.added.length, 2, "a result that is on screen is not applied again");
  }
});

test("the same result twice at once is applied once, or again when the first one fails", async () => {
  for (const firstLoads of [true, false]) {
    const first = deferred<boolean>();
    let adds = 0;
    const p = await player({ torrent: true, add: () => (adds++ === 0 ? first.promise : true) });
    await p.deliver(good);
    await p.deliver(good);
    first.resolve(firstLoads);
    await settle();
    assert.equal(p.view().status, "synced");
    assert.equal(p.added.length, firstLoads ? 1 : 2);
  }
});

test("a sync stays shown as it was when Try again only finds an offer or nothing", async () => {
  for (const [first, status] of [
    [good, "synced"],
    [delay, "synced"],
    [swap, "synced"],
    [outcome("apply", {}, { bestEffort: true }), "best-effort"],
  ] as const) {
    for (const next of [outcome("offer", { offsetSec: 9 }), outcome("refuse")]) {
      const p = await player({ outcome: first });
      assert.equal(p.view().status, status);
      const after = await p.retry(next);
      assert.equal(after.status, status);
      assert.equal(after.offer, null, "an offer that is not on screen is not shown as applied");
    }
  }
});

test("an offer goes away when a later check refuses", async () => {
  const p = await player({ outcome: outcome("offer") });
  assert.equal(p.view().status, "offer");
  const after = await p.retry(outcome("refuse"));
  assert.equal(after.status, "declined");
  assert.equal(after.offer, null);
});

test("a sync stays shown when a later one cannot be applied", async () => {
  let full = false;
  let resetFails = false;
  const cases: Array<[string, Options, unknown, () => void]> = [
    ["styled subtitle", { trackUrl: "https://subs.test/track.ass" }, good, () => {}],
    ["full disk", { diskFull: () => full }, good, () => (full = true)],
    ["empty swap", { swapFails: true }, swap, () => {}],
    ["failed check", {}, new Error("fixture check failure"), () => {}],
    [
      "failed FPS reset",
      {
        resetFps: async () => {
          if (resetFails) throw new Error("fixture reset failure");
        },
      },
      good,
      () => (resetFails = true),
    ],
  ];
  for (const [name, options, next, breakIt] of cases) {
    const p = await player({ ...options, outcome: delay });
    assert.equal(p.view().status, "synced", name);
    breakIt();
    assert.equal((await p.retry(next)).status, "synced", name);
    assert.equal(p.added.length, 0, name);
  }
});

test("a styled subtitle that needs a rewrite is declined, not an error", async () => {
  const p = await player({ outcome: good, trackUrl: "https://subs.test/track.ass" });
  assert.equal(p.view().status, "declined");
});

test("Undo during Try again drops its result", async () => {
  const pending = deferred<unknown>();
  const options: Options = { outcome: good };
  const p = await player(options);
  options.outcome = pending.promise;
  p.view().retry();
  await settle();
  p.view().revert();
  pending.resolve(equal);
  await settle();
  assert.equal(p.added.length, 1);
  assert.equal(p.view().status, "idle");
});

test("stopping while the synced track loads puts the original track back", async () => {
  const load = deferred<boolean>();
  const p = await player({ outcome: good, add: () => load.promise });
  assert.equal(p.view().status, "analyzing");
  p.view().stop();
  load.resolve(true);
  await settle();
  assert.deepEqual(p.calls.slice(-2), ["track 1", "delay 0"]);
  assert.equal(p.view().status, "idle");
});

test("a check that cannot go on does not stay on analyzing", async () => {
  const empty = await player({ outcome: outcome("apply", null) });
  assert.equal(empty.view().status, "declined");
  const bare = await player({ noBridge: true });
  assert.equal(bare.view().status, "idle");
  bare.view().run();
  await settle();
  assert.equal(bare.view().status, "error");
});

test("an offer applies to a subtitle whose cues the player does not hold", async () => {
  const p = await player({ outcome: outcome("offer"), noBridgeCues: true });
  p.view().applyOffer();
  await settle();
  assert.equal(p.view().status, "synced");
  assert.equal(p.added.length, 1);
});

test("only the last of two Try again clicks counts", async () => {
  for (const early of [equal, new Error("fixture check failure")]) {
    const first = deferred<unknown>();
    const options: Options = { outcome: outcome("refuse") };
    const p = await player(options);
    options.outcome = first.promise;
    p.view().retry();
    await settle();
    assert.equal((await p.retry(good)).status, "synced");
    if (early instanceof Error) first.reject(early);
    else first.resolve(early);
    await settle();
    assert.equal(p.view().status, "synced");
    assert.equal(p.added.length, 1);
  }
});

test("a torrent check in the background does not end a running Try again", async () => {
  const pending = deferred<unknown>();
  const options: Options = { torrent: true };
  const p = await player(options);
  await p.deliver(outcome("refuse"));
  options.outcome = pending.promise;
  p.view().retry();
  assert.equal((await p.deliver(outcome("refuse", {}, { pCorrect: 0.9 }))).status, "analyzing");
  pending.resolve(good);
  await settle();
  assert.equal(p.view().status, "synced");
});

test("feedback reports the sync on screen, never a dropped result or a swapped subtitle", async () => {
  const p = await player({ outcome: good });
  (await p.retry(worse)).feedback(true);
  assert.deepEqual(p.reported, [good.candidate]);

  const swapped = await player({ outcome: swap });
  swapped.view().feedback(true);
  assert.deepEqual(swapped.reported, []);

  const offered = await player({ outcome: outcome("offer") });
  offered.view().applyOffer();
  await settle();
  offered.view().feedback(true);
  assert.deepEqual(offered.reported, [outcome("offer").candidate]);
});

test("a check started by hand survives its own synced track and can be tried again", async () => {
  const load = deferred<boolean>();
  const options: Options = { automatic: false, outcome: good, add: () => load.promise };
  const p = await player(options);
  assert.deepEqual(p.runs, []);
  p.view().run();
  await settle();
  const synced = { id: "2", title: "Synced (SRT)" };
  p.view(synced);
  load.resolve(true);
  await settle();
  assert.equal(p.view(synced).status, "synced");
  options.outcome = equal;
  p.view(synced).retry();
  await settle();
  assert.equal(p.view(synced).status, "synced");
  assert.equal(p.added.length, 2);
});

test("a check started by hand goes on when the automatic one becomes possible", async () => {
  const pending = deferred<unknown>();
  const options: Options = { automatic: false, outcome: pending.promise };
  const p = await player(options);
  p.view().run();
  await settle();
  options.automatic = true;
  p.view();
  pending.resolve(good);
  await settle();
  assert.equal(p.view().status, "synced");
  assert.deepEqual(p.runs, [true]);
});

test("drift correction follows the cues on screen", async () => {
  const p = await player({ outcome: good, drift: true });
  assert.deepEqual(p.monitored(), [2], "a rewritten track is watched with its own times");
  await p.retry(equal);
  assert.deepEqual(p.monitored(), [5]);
  const moved = await player({ outcome: delay, drift: true });
  assert.deepEqual(moved.monitored(), [0], "a delay leaves the cue times alone");
});

test("a check for a subtitle the user left does nothing after they come back to it", async () => {
  const pending = deferred<unknown>();
  const p = await player({ outcome: pending.promise });
  p.view({ id: "3", lang: "en" });
  p.view();
  pending.resolve(good);
  await settle();
  assert.deepEqual(p.calls, []);
  assert.equal(p.view().status, "idle");
});

test("a retry does nothing once the next episode plays, even with a synced track selected", async () => {
  const pending = deferred<unknown>();
  const options: Options = { outcome: good };
  const p = await player(options);
  const synced = { id: "2", title: "Synced (SRT)" };
  options.outcome = pending.promise;
  p.view(synced).retry();
  await settle();
  p.render("https://media.test/b.mkv", synced);
  pending.resolve(equal);
  await settle();
  assert.equal(p.added.length, 1);
  assert.equal(p.render("https://media.test/b.mkv", synced).status, "idle");
});

test("a torrent offer goes away when a later check syncs the subtitle", async () => {
  const p = await player({ torrent: true });
  assert.equal((await p.deliver(outcome("offer"))).status, "offer");
  const after = await p.deliver(good);
  assert.equal(after.status, "synced");
  assert.equal(after.offer, null);
});

test("manual timing keeps automatic checks off for that media until the user asks for one", async () => {
  const p = await player({ outcome: good });
  p.view().suspendForManualTiming();
  const french = { id: "4", lang: "fr" };
  p.view(french);
  await settle();
  assert.deepEqual(p.runs, [false]);
  p.view(french).run();
  await settle();
  assert.deepEqual(p.runs, [false, true]);
  assert.equal(p.view(french).status, "synced");
});

test("a player that never answers does not block the subtitle for good", async () => {
  let adds = 0;
  const p = await player({
    outcome: good,
    add: () => (adds++ === 0 ? new Promise<boolean>(() => {}) : true),
  });
  p.view({ id: "3", lang: "en" });
  assert.equal((await p.retry(good)).status, "synced");
  assert.equal(p.added.length, 2);
});

test("an offer is replaced only by one that is at least as good", async () => {
  const strong = outcome("offer", { offsetSec: 4 });
  const same = outcome("offer", { offsetSec: 6 });
  const weak = outcome("offer", { offsetSec: 7, ratio: 1 }, { pCorrect: 0.5 });
  const p = await player({ torrent: true });
  await p.deliver(strong);
  assert.equal((await p.deliver(weak)).offer, strong);
  assert.equal((await p.deliver(same)).offer, strong, "nobody asked for another one");
  assert.equal((await p.retry(weak)).offer, strong);
  assert.equal((await p.retry(same)).offer, same);
});

test("a Try again that was replaced adds nothing once its download ends", async () => {
  const download = deferred<void>();
  const options: Options = { outcome: outcome("refuse"), swapWaits: download.promise };
  const p = await player(options);
  await p.retry(swap);
  options.outcome = outcome("refuse");
  p.view().retry();
  download.resolve();
  await settle();
  assert.deepEqual(p.written, []);
  assert.equal(p.added.length, 0);
  assert.equal(p.view().status, "declined");
});

test("a Try again that was replaced adds nothing once its file is written", async () => {
  const write = deferred<void>();
  const options: Options = { outcome: outcome("refuse"), tempFails: write.promise };
  const p = await player(options);
  await p.retry(good);
  options.outcome = outcome("refuse");
  p.view().retry();
  write.resolve();
  await settle();
  assert.equal(p.added.length, 0);
  assert.equal(p.view().status, "declined");
});

test("a synced track that loads after the user left and came back changes nothing", async () => {
  const load = deferred<boolean>();
  const p = await player({ outcome: good, add: () => load.promise });
  assert.equal(p.added.length, 1);
  p.view({ id: "3", lang: "en" });
  p.view();
  load.resolve(true);
  await settle();
  assert.ok(!p.calls.includes("delay 0"));
  assert.equal(p.view().status, "idle");
});

test("a synced track that was already loading is shown with its own timing", async () => {
  const load = deferred<boolean>();
  const options: Options = { outcome: outcome("refuse"), add: () => load.promise };
  const p = await player(options);
  await p.retry(good);
  options.outcome = outcome("refuse");
  p.view().retry();
  load.resolve(true);
  await settle();
  assert.equal(p.calls.at(-1), "delay 0");
  assert.equal(p.view().status, "synced");
});

test("a synced track the player refuses leaves the user's own delay alone", async () => {
  for (const add of [() => false, () => Promise.reject<boolean>(new Error("player closed"))]) {
    const options: Options = { automatic: false, outcome: good, add };
    const p = await player(options);
    const view = () => p.render("https://media.test/a.mkv", { id: "1", lang: "en" }, 3.5);
    view().run();
    await settle();
    assert.equal(view().status, "error");
    options.outcome = outcome("apply", { offsetSec: 0.05, ratio: 1 });
    view().retry();
    await settle();
    assert.equal(view().status, "synced");
    view().revert();
    assert.deepEqual(
      p.calls.filter((call) => /^(?:delay|track)/.test(call)),
      [],
    );
  }
});

test("the next episode ends the last one's work, even with a synced track selected", async () => {
  const p = await player({ torrent: true, drift: true });
  await p.deliver(good);
  const synced = { id: "2", title: "Synced (SRT)" };
  p.view(synced);
  assert.deepEqual([p.monitored().length, p.stopped()], [1, 0]);
  p.render("https://media.test/b.mkv", synced);
  assert.deepEqual([p.monitored().length, p.stopped()], [0, 1]);
});

test("an offer the user took is not replaced by a weaker automatic sync", async () => {
  const p = await player({ torrent: true });
  await p.deliver(outcome("offer", {}, { pCorrect: 0.9 }));
  p.view().applyOffer();
  await settle();
  const after = await p.deliver(outcome("apply", { offsetSec: 9, ratio: 1 }, { pCorrect: 0.9 }));
  assert.equal(after.status, "synced");
  assert.equal(p.calls.at(-1), "delay 0");
});

test("turning automatic sync off ends the automatic check", async () => {
  const options: Options = { torrent: true };
  const p = await player(options);
  assert.equal(p.view().status, "analyzing");
  options.automatic = false;
  p.view();
  assert.equal(p.view().status, "idle");
  assert.equal(p.stopped(), 1);
  await p.deliver(good);
  assert.equal(p.added.length, 0);
});

test("turning automatic sync off while its synced track loads puts the original track back", async () => {
  for (const earlier of [null, outcome("apply", { ratio: 1 }, { pCorrect: 0.5 })]) {
    const load = deferred<boolean>();
    const options: Options = { torrent: true, add: () => load.promise };
    const p = await player(options);
    if (earlier) assert.equal((await p.deliver(earlier)).status, "synced");
    await p.deliver(good);
    assert.equal(p.added.length, 1);
    options.automatic = false;
    p.view();
    load.resolve(true);
    await settle();
    assert.equal(p.view().status, "idle");
    assert.deepEqual(p.calls.slice(-2), ["track 1", "delay 0"]);
  }
});

test("turning automatic sync off keeps the sync on screen", async () => {
  const options: Options = { outcome: good };
  const p = await player(options);
  options.automatic = false;
  p.view();
  assert.equal(p.view().status, "synced");
  assert.ok(!p.calls.includes("track 1"));
});

test("turning automatic sync off leaves what the user asked for running", async () => {
  const pending = deferred<unknown>();
  const retried: Options = { torrent: true };
  const p = await player(retried);
  await p.deliver(outcome("refuse"));
  await p.retry(pending.promise);
  retried.automatic = false;
  p.view();
  assert.equal(p.stopped(), 1, "only the automatic checks end");
  assert.equal((await p.deliver(good)).status, "analyzing");
  assert.equal(p.added.length, 0);
  pending.resolve(good);
  await settle();
  assert.equal(p.view().status, "synced");

  const started: Options = { torrent: true };
  const q = await player(started);
  q.view().run();
  await settle();
  started.automatic = false;
  q.view();
  assert.equal(q.view().status, "analyzing");
  assert.equal((await q.deliver(good)).status, "synced");
});

test("feedback says nothing about a subtitle the user left", async () => {
  const p = await player({ outcome: good });
  p.view({ id: "3", lang: "en" }).feedback(true);
  assert.deepEqual(p.reported, []);
});

test("a sync is still shown after leaving its subtitle during Try again", async () => {
  const p = await player({ outcome: good });
  assert.equal((await p.retry(new Promise(() => {}))).status, "analyzing");
  p.view({ id: "3", lang: "en" });
  p.view();
  assert.equal(p.view().status, "synced");
});

test("asking for a check while a sync is on screen keeps it unless a better one comes", async () => {
  const options: Options = { outcome: good };
  const p = await player(options);
  options.outcome = worse;
  p.view().run();
  await settle();
  assert.equal(p.view().status, "synced");
  assert.equal(p.calls.at(-1), "delay 0");
});

test("Try again checks with the player's own subtitle FPS", async () => {
  let runs: boolean[] = [];
  const checksBefore: number[] = [];
  const p = await player({ resetFps: async () => void checksBefore.push(runs.length) });
  runs = p.runs;
  checksBefore.length = 0;
  p.view().retry();
  await settle();
  assert.deepEqual(checksBefore, [1]);
  assert.deepEqual(p.runs, [false, true]);
});
