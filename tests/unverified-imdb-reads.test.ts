// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import * as episodeProgress from "../src/lib/episode-progress.ts";
import { flushPromises, hookHarness, loadModule } from "./helpers/hook-harness.ts";

const { simklWatchedForId } = loadModule("src/lib/simkl/list-status.ts", {
  "@/lib/active-profile-id": {},
  "./activities/disk": {},
  "./activities/gate": {},
  "./client": {},
  "./ids": {},
  "./session": { subscribeSession() {} },
});

const meta = { id: "mx:507:show", type: "series" as const, name: "Show" };

/** The episodes the player marks as seen when Trakt and Simkl each know one of `tt9`. */
async function seenEpisodes(imdbIdVerified: boolean | undefined) {
  const h = hookHarness("src/views/player/hooks/use-player-watched.ts", "usePlayerWatched", {
    "@/lib/episode-progress": episodeProgress,
    "@/lib/manual-watched": {
      manualWatchedVersion: () => 0,
      subscribeManualWatched: () => () => {},
    },
    "@/lib/simkl/list-status": {
      loadSimklWatchedMap: async () => new Map([["tt9", new Set(["1:4"])]]),
      simklWatchedForId,
    },
    "@/lib/simkl/provider": { useSimkl: () => ({ isConnected: true }) },
    "@/lib/trakt/history": { fetchWatchedKeySet: async () => new Set(["imdb:tt9:1:2"]) },
    "@/lib/trakt/provider": { useTrakt: () => ({ isConnected: true }) },
    "@/lib/meta-resource": {},
    "@/lib/read-at-version": { readAtVersion: (_version: number, read: () => unknown) => read() },
    "@/lib/stremio": {},
    "@/lib/stremio-watched": {},
  });
  const params = { meta, authKey: null, imdbId: "tt9", imdbIdVerified, enabled: true };
  h.render(params);
  await flushPromises();
  const { watchedFor } = h.render(params);
  return [1, 2, 3, 4].filter((episode) => watchedFor({ season: 1, episode, name: "" }));
}

test("the player marks nothing as seen under a guessed IMDb id", async () => {
  assert.deepEqual(await seenEpisodes(false), []);
  assert.deepEqual(await seenEpisodes(true), [2, 4]);
  assert.deepEqual(await seenEpisodes(undefined), [2, 4]);
});
