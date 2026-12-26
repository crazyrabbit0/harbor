// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import type { DownloadItem } from "../src/lib/download/downloads-store.ts";
import { downloadPlayerSrc } from "../src/lib/download/player-src.ts";
import * as adFingerprint from "../src/lib/skip-intro/fingerprint.ts";
import { flushPromises, hookHarness, loadModule } from "./helpers/hook-harness.ts";
import { simklScrobbleHarness } from "./helpers/tracker-scrobble-harness.ts";
import { ofType, treeHarness } from "./helpers/tree-render.ts";

const meta = { id: "mx:507:show", type: "series" as const, name: "Show" };

async function simklWatch(imdbIdVerified: boolean | undefined) {
  const h = simklScrobbleHarness({ meta, imdbId: "tt9", imdbIdVerified });
  h.state.historyOk = false;
  h.at({ status: "playing", sec: 300 });
  h.at({ status: "ended", sec: 1490 });
  await h.settle();
  const info = h.watched[0][2] as { imdb?: string };
  return { history: info.imdb, queued: h.queue()[0].imdb };
}

test("a guessed IMDb id is not written to the Simkl history", async () => {
  assert.deepEqual(await simklWatch(false), { history: undefined, queued: undefined });
  assert.deepEqual(await simklWatch(true), { history: "tt9", queued: "tt9" });
  assert.deepEqual(await simklWatch(undefined), { history: "tt9", queued: "tt9" });
});

async function homeServerWrites(imdbIdVerified: boolean | undefined) {
  const writes: string[] = [];
  const identity = { imdbId: "tt9", season: 1, episode: 2 };
  const h = hookHarness("src/lib/media-server/progress-sync.ts", "useMediaServerProgress", {
    "@/lib/player/playback-clock": { getPlaybackPosition: () => 1490 },
    "./connections": {
      mediaServerConnections: () => [{ id: "c", enabled: true, writeProgress: true, fanOut: true }],
    },
    "./index-store": {
      mediaServerItems: async () => [{ id: "item", connectionId: "c", identity }],
      identityMatches: (a: { imdbId?: string }, b: { imdbId?: string }) => a.imdbId === b.imdbId,
    },
    "./sync": {
      mediaServerAdapter: () => ({
        setWatched: async () => void writes.push("watched"),
        reportProgress: async () => void writes.push("progress"),
      }),
    },
  });
  const src = { meta, imdbId: "tt9", imdbIdVerified, episode: { season: 1, episode: 2 } };
  h.render({ src, snap: { status: "ended", positionSec: 1490, durationSec: 1500 } });
  await flushPromises();
  return writes;
}

test("a guessed IMDb id marks nothing as watched on a home server", async () => {
  assert.deepEqual(await homeServerWrites(false), []);
  assert.deepEqual(await homeServerWrites(true), ["watched"]);
  assert.deepEqual(await homeServerWrites(undefined), ["watched"]);
});

/** The title the player looks reported ads up under. */
function adsLookedUpUnder(imdbIdVerified: boolean | undefined) {
  let asked: string | undefined;
  const fetchAdSegments = async (content: string) => {
    asked = content;
    return [];
  };
  const h = treeHarness(
    "src/lib/skip-intro/index.ts",
    { "./fingerprint": adFingerprint, "./adcorpus": { fetchAdSegments } },
    { lenient: true },
  );
  const stream = { infoHash: "abc", fileIdx: 0 };
  h.run(() =>
    h.exports.useAdSegments(
      { meta, imdbId: "tt9", imdbIdVerified },
      stream,
      "https://a.test",
      true,
    ),
  );
  return asked;
}

test("ads are looked up under the title's own id when its IMDb id was a guess", () => {
  assert.equal(adsLookedUpUnder(false), meta.id);
  assert.equal(adsLookedUpUnder(true), "tt9");
  assert.equal(adsLookedUpUnder(undefined), "tt9");
});

test("a downloaded title keeps whether its IMDb id was a guess", () => {
  const item = { path: "C:\\dl\\show.mkv", title: "Show", subtitle: null } as DownloadItem;
  const guessed = downloadPlayerSrc(meta, undefined, item, {
    imdbId: "tt9",
    imdbIdVerified: false,
  });
  assert.equal(guessed.imdbIdVerified, false);
});

test("a home-server copy picked in Big Picture keeps whether its IMDb id was a guess", async () => {
  const opened: Array<{ imdbId?: string; imdbIdVerified?: boolean }> = [];
  const item = { id: "i", connectionId: "c", identity: {}, versions: [] };
  const playback = loadModule("src/lib/media-server/playback.ts", {
    "./sync": {
      mediaServerAdapter: () => ({ playback: async () => ({ url: "http://10.0.0.5/a" }) }),
    },
    "./connections": {},
    "./index-store": {},
    "./playback-policy": {},
  });
  const h = treeHarness(
    "src/views/big-picture/bp-streams.tsx",
    {
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/hooks/use-media-server-health": { useMediaServerHealth: () => ({ c: "active" }) },
      "@/lib/media-server/playback": playback,
      "./bp-back": { pushBpBack() {} },
      "./bp-i18n": { useBpT: () => (key: string) => key },
      "./use-bp-page-modal": { useBpPageModal: () => () => {} },
      "./use-bp-streams": {
        useBpStreams: () => ({
          imdbId: "tt9",
          imdbIdVerified: false,
          streams: [],
          localFiles: [],
          homeServerCopies: [{ key: "k", connectionId: "c", itemId: "i", version: { id: "v" } }],
          homeServerConnections: [{ id: "c", provider: "plex", name: "Home" }],
          homeServerItems: [item],
        }),
      },
      "./use-bp-stream-play": {
        useBpStreamPlay: () => ({ openLocal: (src: (typeof opened)[number]) => opened.push(src) }),
      },
    },
    {
      lenient: true,
      globals: { window: { requestAnimationFrame: () => 1, cancelAnimationFrame() {} } },
    },
  );
  const tree = h.render({ type: h.exports.BpStreams, props: { meta, onClose() {} } });
  ofType(tree, "BpHomeServerRow")[0].props.onPick();
  await flushPromises();
  assert.deepEqual(
    opened.map((src) => [src.imdbId, src.imdbIdVerified]),
    [["tt9", false]],
  );
});
