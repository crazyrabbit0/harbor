// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import * as episodeProgress from "../src/lib/episode-progress.ts";
import { emptySnapshot } from "../src/lib/player/bridge.ts";
import { buildContext } from "../src/views/player/hooks/use-auto-sync.helpers.ts";
import { flushPromises, hookHarness, loadModule } from "./helpers/hook-harness.ts";
import { treeHarness } from "./helpers/tree-render.ts";

const { simklWatchedForId } = loadModule("src/lib/simkl/list-status.ts", {
  "@/lib/active-profile-id": {},
  "./activities/disk": {},
  "./activities/gate": {},
  "./client": {},
  "./ids": {},
  "./session": { subscribeSession() {} },
});

const meta = { id: "mx:507:show", type: "series" as const, name: "Show" };

/** The episodes marked as seen after each step when Trakt and Simkl each know one of `tt9`. */
async function seenEpisodes(...steps: (boolean | undefined)[]) {
  let simklAnswers = true;
  const h = hookHarness("src/views/player/hooks/use-player-watched.ts", "usePlayerWatched", {
    "@/lib/episode-progress": episodeProgress,
    "@/lib/manual-watched": {
      manualWatchedVersion: () => 0,
      subscribeManualWatched: () => () => {},
    },
    "@/lib/simkl/list-status": {
      loadSimklWatchedMap: async () => {
        if (!simklAnswers) throw new Error("offline");
        return new Map([["tt9", new Set(["1:4"])]]);
      },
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
  const seen: number[][] = [];
  for (const imdbIdVerified of steps) {
    const params = { meta, authKey: null, imdbId: "tt9", imdbIdVerified, enabled: true };
    h.render(params);
    await flushPromises();
    const { watchedFor } = h.render(params);
    seen.push([1, 2, 3, 4].filter((episode) => watchedFor({ season: 1, episode, name: "" })));
    simklAnswers = false;
  }
  return seen;
}

test("the player marks nothing as seen under a guessed IMDb id", async () => {
  assert.deepEqual(await seenEpisodes(false), [[]]);
  assert.deepEqual(await seenEpisodes(true), [[2, 4]]);
  assert.deepEqual(await seenEpisodes(undefined), [[2, 4]]);
  assert.deepEqual(await seenEpisodes(true, false), [[2, 4], []], "what was known is dropped");
});

test("no age rating is shown for a guessed IMDb id", async () => {
  const shown = async (verified: boolean | undefined) => {
    const asked: string[] = [];
    const h = treeHarness("src/views/player/hooks/use-content-advisory.ts", {
      "@/lib/player/content-advisory-ignore": { isAdvisoryIgnored: () => false },
      "@/lib/providers/harbor-imdb": {
        harborImdbParental: async (id: string) => {
          asked.push(id);
          return [{ category: "Violence", severity: "Mild" }];
        },
        harborImdbMpaRating: () => "R",
      },
    });
    const advisory = () =>
      h.run(() =>
        h.exports.useContentAdvisory(true, "tt9", verified, "https://cdn.example/1", true),
      );
    advisory();
    await flushPromises();
    const { categories, imdbId, mpaRating } = advisory();
    return [asked, categories.length, imdbId, mpaRating];
  };
  assert.deepEqual(await shown(false), [[], 0, null, null]);
  for (const known of [true, undefined])
    assert.deepEqual(await shown(known), [["tt9"], 1, "tt9", "R"]);
});

test("a local file with a guessed IMDb id is followed by its show's name", () => {
  const keyOf = (imdbIdVerified: boolean | undefined) => {
    const keys: unknown[] = [];
    const h = hookHarness(
      "src/views/player/hooks/use-episode-navigation.ts",
      "useEpisodeNavigation",
      {
        "@/lib/cinemeta": { isAddonNativeMeta: () => false },
        "@/lib/series-episodes": { fetchAdjacentEpisodes: () => new Promise(() => {}) },
        "@/lib/hidden-episodes": {},
        "@/lib/local-library": {
          localShowEpisodes: () => [],
          findLocalEpisode: (key: unknown) => keys.push(key),
        },
        "@/lib/player/local-url": { isLocalUrl: () => true },
        "@/views/library/local-tab/show-group": { localPlayerSrc: () => ({}) },
        "@/lib/download/downloads-store": {},
        "@/lib/download/player-src": {},
      },
    );
    const episode = { season: 1, episode: 1, name: "" };
    const src = { meta, url: "file:///1.mkv", imdbId: "tt9", imdbIdVerified, episode };
    const { goToEpisode } = h.render({ src, settings: {}, replacePlayerSrc() {} });
    goToEpisode({ season: 1, episode: 2, name: "" });
    return keys[0];
  };
  assert.deepEqual(keyOf(false), { imdbId: null, title: "Show" });
  for (const known of [true, undefined])
    assert.deepEqual(keyOf(known), { imdbId: "tt9", title: "Show" });
});

test("subtitle timing is not checked against the title of a guessed IMDb id", () => {
  const under = (imdbIdVerified: boolean | undefined) =>
    buildContext(
      { meta, url: "https://cdn.example/1", title: "Show", imdbId: "tt9", imdbIdVerified },
      emptySnapshot,
      "http",
      [],
      { preferredLanguages: ["en"], format: "srt" },
    ).meta?.imdbId;
  assert.equal(under(false), undefined);
  for (const known of [true, undefined]) assert.equal(under(known), "tt9");
});
