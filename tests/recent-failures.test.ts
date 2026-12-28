import assert from "node:assert/strict";
import test from "node:test";
import { recentFailures } from "../src/lib/recent-failures.ts";

const MINUTE = 60_000;

/** How long `key` counts as failed from now on, in whole minutes. */
function minutes(t: any, failures: ReturnType<typeof recentFailures>, key: string): number {
  for (let n = 0; ; n += 1) {
    if (!failures.has(key)) return n;
    t.mock.timers.tick(MINUTE);
  }
}

test("a failed key counts as failed for a minute and longer each time it fails again", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const failures = recentFailures();
  assert.equal(failures.has("a"), false);
  const waits = [];
  for (let i = 0; i < 5; i += 1) {
    failures.add("a");
    waits.push(minutes(t, failures, "a"));
  }
  assert.deepEqual(waits, [1, 5, 15, 15, 15]);
  failures.add("b");
  assert.equal(minutes(t, failures, "b"), 1, "each key has its own steps");
});

test("several who report the same failure count as one", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const failures = recentFailures();
  failures.add("a");
  failures.add("a");
  assert.equal(minutes(t, failures, "a"), 1);
});

test("a real answer sets the steps back to the start", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const failures = recentFailures();
  failures.add("a");
  t.mock.timers.tick(MINUTE);
  failures.answered("a");
  failures.add("a");
  assert.equal(minutes(t, failures, "a"), 1);
});

test("a failure long after the last one is a new hiccup, with the short pause first", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const failures = recentFailures();
  failures.add("a");
  minutes(t, failures, "a");
  t.mock.timers.tick(59 * MINUTE);
  failures.add("a");
  assert.equal(minutes(t, failures, "a"), 5);
  t.mock.timers.tick(60 * MINUTE);
  assert.equal(failures.missed("a"), true);
  failures.add("a");
  assert.equal(minutes(t, failures, "a"), 1);
});

test("with the connection back, everything may be asked at once", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const page = new EventTarget();
  const failures = recentFailures(500, page);
  failures.add("a");
  minutes(t, failures, "a");
  failures.add("a");
  page.dispatchEvent(new Event("online"));
  assert.equal(failures.has("a"), false);
  failures.add("a");
  assert.equal(minutes(t, failures, "a"), 1, "from the start");
});

test("failures are forgotten on request and the oldest go first when there are too many", () => {
  const failures = recentFailures(2);
  for (const key of ["a", "b", "c"]) failures.add(key);
  assert.deepEqual(
    ["a", "b", "c"].map((key) => failures.has(key)),
    [false, true, true],
  );
  failures.clear();
  assert.equal(failures.has("c"), false);
});
