// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test, { type TestContext } from "node:test";
import "./_localstorage-stub.ts";
import * as addonIdPrefixes from "../src/lib/addon-id-prefixes.ts";
import * as addonResources from "../src/lib/addon-resources.ts";
import * as addonsModule from "../src/lib/addons.ts";
import type { Addon } from "../src/lib/addons.ts";
import * as cache from "../src/lib/cache.ts";
import * as cinemeta from "../src/lib/cinemeta.ts";
import * as addonDetect from "../src/lib/streams/addon-detect.ts";
import { fetchAddonStreams } from "../src/lib/streams/addons.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import * as pickerCache from "../src/lib/picker-cache.ts";
import * as failures from "../src/lib/recent-failures.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import * as pluginModule from "../src/lib/streams/plugins/addon.ts";
import * as catalogueBase from "../src/lib/streams/plugins/extension/catalogue-base.ts";
import * as pluginDetail from "../src/lib/streams/plugins/extension/detail.ts";
import * as streamIds from "../src/lib/streams/stream-ids.ts";
import * as titleLookup from "../src/lib/streams/title-imdb-lookup.ts";
import type { PlayEpisode } from "../src/lib/view.tsx";
import { flushPromises, loadModule } from "./helpers/hook-harness.ts";
import { treeHarness } from "./helpers/tree-render.ts";

const RINGS = "The Lord of the Rings: The Rings of Power";

const imdbStreams = {
  manifest: {
    id: "imdb-streams",
    name: "Streams",
    resources: ["stream"],
    types: ["movie", "series"],
    idPrefixes: ["tt"],
  },
  transportUrl: "https://streams.example/manifest.json",
} as unknown as Addon;

const mxStreams = {
  manifest: {
    id: "mx-streams",
    name: "MX",
    resources: [{ name: "stream", types: ["series"], idPrefixes: ["mx:"] }],
    types: ["series"],
  },
  transportUrl: "https://mx.example/manifest.json",
} as unknown as Addon;

const rings: Meta = {
  id: "mx:507:the-rings-of-power",
  type: "series",
  name: RINGS,
  releaseInfo: "2022",
  addonOrigin: { id: "mx-streams", name: "MX" },
};

/** The same title with streams of its own for its first episode only. */
const partly: Meta = {
  ...rings,
  videos: [
    { id: "v1", season: 1, episode: 1, streams: [{ url: "https://a.test/1.mp4" }] },
    { id: "v3", season: 1, episode: 3 },
  ],
};

/** The real `useImdbId` over a scripted title search; `answer` settles the oldest open search unless told which. */
function imdbHook() {
  const asked: unknown[][] = [];
  const open: Array<(id: string | null) => void> = [];
  const h = treeHarness("src/views/play-picker/use-imdb-id.ts", {
    "@/lib/cinemeta": cinemeta,
    "@/lib/providers/anime-kitsu-addon": { animeKitsuMeta: async () => null },
    "@/lib/providers/anime-mapping": {
      externalToKitsu: async () => null,
      kitsuToImdb: async () => null,
    },
    "@/lib/providers/tmdb": { tmdbImdbId: async () => null },
    "@/lib/streams/title-imdb-lookup": {
      ...titleLookup,
      findImdbByTitle: (...args: unknown[]) => {
        asked.push(args);
        return new Promise<string | null>((resolve) => open.push(resolve));
      },
    },
  });
  return {
    asked,
    render: (meta: Meta, options?: { addons?: Addon[] | null; episode?: PlayEpisode }) =>
      h.run(() => h.exports.useImdbId(meta, undefined, options?.addons ?? null, options?.episode)),
    answer: async (id: string | null, which = 0) => {
      open.splice(which, 1)[0]?.(id);
      await flushPromises();
    },
  };
}

const searching = { id: null, verified: false, pending: true };
const matched = (id: string | null) => ({ id, verified: false, pending: false });

test("a title no addon can stream is held until its name lookup answers", async () => {
  const h = imdbHook();
  assert.equal(h.render(rings, { addons: null }).pending, false, "the addons are not loaded yet");
  assert.deepEqual(h.asked, []);
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), searching);
  assert.deepEqual(h.asked, [["series", RINGS, "2022"]]);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), matched("tt7631058"));
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), matched("tt7631058"));
  assert.equal(h.asked.length, 1, "one search per title");
});

test("a title without a match is released with no id", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  await h.answer(null);
  assert.deepEqual(h.render(rings, { addons: [imdbStreams] }), matched(null));
});

test("a title is searched with the year of its date when nothing else names one", () => {
  const { releaseInfo: _, ...undated } = rings;
  const yearAskedFor = (dates: Partial<Meta>) => {
    const h = imdbHook();
    h.render({ ...undated, ...dates }, { addons: [imdbStreams] });
    return h.asked.map(([, , release]) => release);
  };
  const released = "1995-03-04T00:00:00.000Z";
  assert.deepEqual(yearAskedFor({}), [undefined]);
  assert.deepEqual(yearAskedFor({ released }), [released]);
  assert.deepEqual(yearAskedFor({ releaseDate: "1996-01-01", released }), ["1996-01-01"]);
  assert.deepEqual(yearAskedFor({ releaseInfo: "1997", released }), ["1997"]);
  assert.deepEqual(yearAskedFor({ releaseInfo: "Ended", released }), [released]);
});

test("a title its own addon streams is not held or searched for", () => {
  const h = imdbHook();
  assert.equal(h.render(rings, { addons: [imdbStreams, mxStreams] }).pending, false);
  assert.deepEqual(h.asked, []);
});

test("a title is looked up for an episode without streams although another one has some", async () => {
  const h = imdbHook();
  const at = (episode: number) =>
    h.render(partly, { addons: [imdbStreams], episode: { season: 1, episode } });
  assert.equal(at(1).pending, false);
  assert.deepEqual(h.asked, []);
  assert.deepEqual(at(3), searching);
  await h.answer("tt7631058");
  assert.deepEqual(at(3), matched("tt7631058"));
  assert.equal(at(1).id, null, "the episode with streams keeps to them");
});

test("a title whose addon names its IMDb id is searched with it at once", () => {
  const named = { ...rings, imdb_id: "tt7631058" };
  const known = { id: "tt7631058", verified: true, pending: false };
  try {
    for (const settings of [{}, { cinemetaEnabled: false }]) {
      localStorage.setItem("harbor.settings", JSON.stringify(settings));
      const h = imdbHook();
      const label = JSON.stringify(settings);
      assert.deepEqual(h.render(named, { addons: [imdbStreams] }), known, label);
      assert.equal(h.render(named, { addons: [imdbStreams, mxStreams] }).id, null, label);
      assert.deepEqual(h.asked, [], label);
    }
  } finally {
    localStorage.removeItem("harbor.settings");
  }
});

test("an episode with streams of its own needs no IMDb id that its addon names", () => {
  const h = imdbHook();
  const at = (episode: number) =>
    h.render(
      { ...partly, imdb_id: "tt7631058" },
      { addons: [imdbStreams], episode: { season: 1, episode } },
    ).id;
  assert.deepEqual([at(3), at(1)], ["tt7631058", null]);
});

test("an answer for the previous title is not used for the next one", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  assert.equal(h.render(next, { addons: [imdbStreams] }).pending, true);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(next, { addons: [imdbStreams] }), searching);
  await h.answer("tt9");
  assert.equal(h.render(next, { addons: [imdbStreams] }).id, "tt9");
});

test("the match of the previous title is gone as soon as the next one opens", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  await h.answer("tt7631058");
  assert.equal(h.render(rings, { addons: [imdbStreams] }).id, "tt7631058");
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  assert.deepEqual(h.render(next, { addons: [imdbStreams] }), searching);
});

test("a late answer for the previous title does not reopen the lookup of the next one", async () => {
  const h = imdbHook();
  h.render(rings, { addons: [imdbStreams] });
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  h.render(next, { addons: [imdbStreams] });
  await h.answer("tt9", 1);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(next, { addons: [imdbStreams] }), matched("tt9"));
});

test("an IMDb title resolves to itself at once", () => {
  const h = imdbHook();
  const meta = { ...rings, id: "tt7631058" };
  h.render(meta, { addons: [imdbStreams] });
  assert.deepEqual(h.render(meta, { addons: [imdbStreams] }), {
    id: "tt7631058",
    verified: true,
    pending: false,
  });
  assert.deepEqual(h.asked, []);
});

test("a title without a known IMDb id goes by the same name search", async () => {
  const h = imdbHook();
  const film: Meta = { id: "tmdb:movie:1", type: "movie", name: "Dune", releaseInfo: "2021" };
  h.render(film);
  await flushPromises();
  assert.deepEqual(h.asked, [["movie", "Dune", "2021"]]);
  await h.answer("tt1160419");
  assert.deepEqual(h.render(film), matched("tt1160419"));
});

test("stream ids stay unset while the lookup is open", async () => {
  const built: unknown[] = [];
  const h = treeHarness("src/views/play-picker/use-stream-ids.ts", {
    "@/lib/streams/anime-identity": {
      buildStreamIdsWithIdentity: async (id: string, _episode: unknown, imdbId: string | null) => {
        built.push(imdbId);
        return imdbId ? [id, imdbId] : [id];
      },
    },
  });
  const render = (imdbId: string | null, pending: boolean) =>
    h.run(() => h.exports.useStreamIds(rings, undefined, imdbId, pending));
  render(null, true);
  await flushPromises();
  assert.equal(render(null, true), null);
  assert.deepEqual(built, []);
  render("tt7631058", false);
  await flushPromises();
  assert.deepEqual(render("tt7631058", false), [rings.id, "tt7631058"]);
  assert.equal(render(null, true), null, "a new lookup takes the old ids away in the same render");
  assert.equal(render("tt9", false), null, "ids from before the lookup never start a search");
  await flushPromises();
  assert.deepEqual(render("tt9", false), [rings.id, "tt9"]);
});

/** The real title search over a scripted network. */
function titleSearch(reply: (url: string) => Promise<unknown>) {
  const urls: string[] = [];
  const signals: unknown[] = [];
  const timers = new Map<number, { ms: number; run: () => void }>();
  let timerId = 0;
  const api = loadModule(
    "src/lib/streams/title-imdb-lookup.ts",
    {
      "@/lib/addon-id-prefixes": addonIdPrefixes,
      "@/lib/addon-resources": addonResources,
      "@/lib/addons": addonsModule,
      "@/lib/cache": cache,
      "@/lib/cinemeta": cinemeta,
      "@/lib/recent-failures": failures,
      "@/lib/safe-fetch": {
        safeFetch: (url: string, init?: RequestInit) => {
          urls.push(url);
          signals.push(init?.signal);
          return reply(url);
        },
      },
      "./addon-detect": addonDetect,
      "./plugins/extension/catalogue-base": catalogueBase,
      "./plugins/extension/detail": pluginDetail,
    },
    {
      setTimeout: (run: () => void, ms: number) => (timers.set(++timerId, { ms, run }), timerId),
      clearTimeout: (id: number) => void timers.delete(id),
    },
  );
  return { find: api.findImdbByTitle, urls, signals, timers };
}

const metas = [{ id: "tt7631058", name: RINGS, releaseInfo: "2022-" }];

test("a found title is searched once per session", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.deepEqual(s.urls, [
    `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(RINGS)}.json`,
  ]);
  assert.equal(s.timers.size, 0, "no timer is left behind");
});

test("another spelling of the same name and year is not searched for again", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.equal(await s.find("series", ` ${RINGS.toUpperCase()} `, "Sep 2022"), "tt7631058");
  assert.equal(s.urls.length, 1);
  assert.equal(await s.find("series", RINGS, "1999"), null, "another year is another title");
  assert.equal(s.urls.length, 2);
});

test("a movie and a series with the same name and year are searched separately", async () => {
  const s = titleSearch(async (url) => {
    const id = url.includes("/movie/") ? "tt1" : "tt2";
    return { ok: true, json: async () => ({ metas: [{ ...metas[0], id }] }) };
  });
  assert.equal(await s.find("series", RINGS, "2022"), "tt2");
  assert.equal(await s.find("movie", RINGS, "2022"), "tt1");
});

test("a title without a name is not searched for", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  assert.equal(await s.find("series", undefined, "2022"), null);
  assert.equal(await s.find("series", " ", "2022"), null);
  assert.deepEqual(s.urls, []);
});

test("a name that is no text gives no id instead of an error the picker waits on", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  for (const name of [1917, true, [], {}]) {
    assert.equal(await s.find("movie", name as unknown as string, "2019"), null);
  }
  assert.deepEqual(s.urls, []);
});

test("views that open together share one search", async () => {
  const open: Array<(response: unknown) => void> = [];
  const s = titleSearch(() => new Promise((resolve) => open.push(resolve)));
  const both = [s.find("series", RINGS, "2022"), s.find("series", RINGS, "2022")];
  for (const reply of open) reply({ ok: true, json: async () => ({ metas }) });
  assert.deepEqual(await Promise.all(both), ["tt7631058", "tt7631058"]);
  assert.equal(s.urls.length, 1);
});

test("a search that never ends is stopped, so a later one can start", async (t: TestContext) => {
  const limit = t.mock.method(AbortSignal, "timeout");
  const s = titleSearch(() => new Promise(() => {}));
  void s.find("series", RINGS, "2022");
  assert.deepEqual(limit.mock.calls[0].arguments, [20_000]);
  assert.equal(s.signals[0], limit.mock.calls[0].result);
});

test("a title Cinemeta does not know is not asked for again at once", async (t: TestContext) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const known: unknown[] = [];
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas: known }) }));
  assert.equal(await s.find("series", RINGS, "2022"), null);
  assert.equal(await s.find("series", RINGS, "2022"), null);
  assert.equal(s.urls.length, 1);
  known.push(...metas);
  t.mock.timers.tick(61_000);
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
});

test("a title Harbor knows is still searched for while Cinemeta gives no titles", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  localStorage.setItem("harbor.settings", JSON.stringify({ cinemetaEnabled: false }));
  try {
    assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  } finally {
    localStorage.removeItem("harbor.settings");
  }
});

test("a failed search gives no id and is tried again next time", async () => {
  const replies = [
    async () => ({ ok: false, json: async () => ({ metas }) }),
    async () => Promise.reject(new Error("offline")),
    async () => ({ ok: true, json: async () => ({ metas: "junk" }) }),
    async () => ({ ok: true, json: async () => ({ metas }) }),
  ];
  const s = titleSearch(() => replies.shift()!());
  for (let i = 0; i < 3; i++) assert.equal(await s.find("series", RINGS, "2022"), null);
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
});

test("a search that hangs is given up so the picker can go on", async () => {
  let reply!: (response: unknown) => void;
  const s = titleSearch(() => new Promise((resolve) => (reply = resolve)));
  const result = s.find("series", RINGS, "2022");
  assert.equal(s.timers.size, 1);
  for (const { ms, run } of s.timers.values()) {
    assert.ok(ms <= 5_000);
    run();
  }
  assert.equal(await result, null);
  reply({ ok: true, json: async () => ({ metas }) });
  await flushPromises();
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058", "the late answer still counts");
  assert.equal(s.urls.length, 1);
});

function pipelineInput(imdbId: string | null, addons: Addon[], meta = rings, number = 3) {
  const api = loadModule(
    "src/lib/streams/episode-pipeline-input.ts",
    {
      "@/lib/addons": addonsModule,
      "@/lib/cinemeta": cinemeta,
      "@/lib/playback-history": { readPlayback: () => null },
      "./addon-priority": { resolveAddonRanks: () => null },
      "./anime-identity-core": { animeAbsoluteFromScopedId: () => null },
      "./plugins/addon": pluginModule,
      "./stream-ids": streamIds,
      "./title-imdb-lookup": titleLookup,
    },
    { window: {} },
  );
  const episode = { season: 1, episode: number };
  return api.buildEpisodePipelineInput({
    meta,
    episode,
    imdbId,
    streamIds: streamIds.buildStreamIds(meta.id, episode, imdbId),
    addons,
    debrids: [],
    settings: DEFAULT,
    strictMode: false,
    filterDisabled: false,
  });
}

test("the addon that listed a series is asked for the episode, not the whole series", () => {
  assert.deepEqual(pipelineInput(null, [imdbStreams, mxStreams]).forcedAddonBases, [
    { base: "https://mx.example", id: `${rings.id}:1:3` },
  ]);
});

test("streams found through a looked-up id go through the usual title checks", () => {
  assert.equal(pipelineInput(null, [imdbStreams]).trust.disabled, true);
  const found = pipelineInput("tt7631058", [imdbStreams]);
  assert.equal(found.trust.disabled, false);
  assert.ok(found.request.ids.includes("tt7631058:1:3"));
  assert.equal(found.request.imdbByTitle, true);
  const own = pipelineInput("tt7631058", [imdbStreams, mxStreams]);
  assert.equal(own.trust.disabled, true, "a title its own addon streams stays unchecked");
  assert.equal(own.request.imdbByTitle, false);
});

test("streams found through the IMDb id an addon names are checked and asked for in the same way", () => {
  const named = pipelineInput("tt7631058", [imdbStreams], { ...rings, imdb_id: "tt7631058" });
  assert.equal(named.trust.disabled, false);
  assert.equal(named.request.imdbByTitle, true);
});

test("an episode without streams is searched by the title although another one has some", () => {
  const none = pipelineInput("tt7631058", [imdbStreams], partly, 3);
  assert.equal(none.presetStreams, undefined);
  assert.equal(none.request.imdbByTitle, true);
  assert.equal(none.trust.disabled, false);
  const own = pipelineInput("tt7631058", [imdbStreams], partly, 1);
  assert.equal(own.presetStreams.length, 1);
  assert.equal(own.request.imdbByTitle, false);
});

const FOUND = "tt7631058";
const list = { picker: { all: [{}] }, rejected: [], debridErrors: [], raw: { addon: [] } };

/** What every source search shares; `ran` gets the IMDb id of each one that is started. */
function searchMocks(ran: Array<string | null>) {
  return {
    "@/lib/auth": { useAuth: () => ({ authKey: "k" }) },
    "@/lib/debrid/registry": { useDebridClients: () => [] },
    "@/lib/settings": { useSettings: () => ({ settings: DEFAULT }) },
    "@/lib/picker-cache": { ...pickerCache, buildPickerConfigHash: () => "hash" },
    "@/lib/streams/plugins": { isPluginAddon: () => false, pluginCacheTokens: () => [] },
    "@/lib/streams/episode-pipeline-input": { buildEpisodePipelineInput: (input: any) => input },
    "@/lib/streams/pipeline": {
      runPipeline: async (input: { imdbId: string | null }) => {
        ran.push(input.imdbId);
        return list;
      },
    },
    "@/lib/streams/title-imdb-lookup": titleLookup,
  };
}

/** Opens the real source search once per IMDb id over one picker cache; gives the searches it ran and whether each opened with a list. */
async function searches(
  addons: Addon[],
  imdbIds: Array<string | null>,
  meta = rings,
  episode?: PlayEpisode,
) {
  pickerCache.clearPickerCache();
  const ran: Array<string | null> = [];
  const shown: boolean[] = [];
  for (const imdbId of imdbIds) {
    const h = treeHarness("src/views/play-picker/use-pipeline-result.ts", {
      ...searchMocks(ran),
      "./picker-utils": { stampAddonOrder() {}, pickerErrorTransport: () => null },
    });
    const input = { meta, episode, imdbId, streamIds: [meta.id], addons, debrids: [] };
    const first = h.run(() => h.exports.usePipelineResult({ ...input, settings: DEFAULT }));
    shown.push(first.result !== null);
    await flushPromises();
  }
  return { ran, shown };
}

test("a source list from before the title was found is not shown once it is", async () => {
  assert.deepEqual(await searches([imdbStreams], [null, null, FOUND, FOUND]), {
    ran: [null, FOUND],
    shown: [false, true, false, true],
  });
});

test("the list of an episode without streams is renewed although another episode has some", async () => {
  const at = async (episode: number) =>
    (await searches([imdbStreams], [null, FOUND], partly, { season: 1, episode })).ran;
  assert.deepEqual(await at(3), [null, FOUND]);
  assert.deepEqual(await at(1), [null]);
});

test("a source list from before the title's IMDb id was named is renewed", async () => {
  const named = { ...rings, imdb_id: FOUND };
  assert.deepEqual((await searches([imdbStreams], [null, FOUND], named)).ran, [null, FOUND]);
});

test("a source list found through the title is kept when a later lookup fails", async () => {
  assert.deepEqual((await searches([imdbStreams], [FOUND, null])).ran, [FOUND]);
});

test("a title its own addon streams keeps its source list whatever its IMDb id", async () => {
  assert.deepEqual((await searches([imdbStreams, mxStreams], [null, FOUND])).ran, [null]);
});

/** The hooks a background search takes its title from, with the IMDb id already found. */
const foundTitle = {
  "@/views/play-picker/use-addons": { useAddons: () => ({ addons: [imdbStreams] }) },
  "@/views/play-picker/use-anime-alt-titles": { useAnimeAltTitles: () => null },
  "@/views/play-picker/use-imdb-id": {
    useImdbId: () => ({ id: FOUND, verified: false, pending: false }),
  },
  "@/views/play-picker/use-stream-ids": { useStreamIds: () => [FOUND] },
  "@/views/play-picker/picker-utils": { stampAddonOrder() {} },
};

/** The searches for the next episode and the lists opened for it, over a list from before its title was found. */
async function nextEpisode(meta: Meta, episode: PlayEpisode) {
  pickerCache.clearPickerCache();
  pickerCache.setPickerCache(meta, episode, list as never, "hash");
  const ran: Array<string | null> = [];
  const opened: unknown[] = [];
  const h = treeHarness("src/views/player/next-episode-prefetch.tsx", {
    ...searchMocks(ran),
    ...foundTitle,
    "@/lib/settings": {
      useSettings: () => ({ settings: { ...DEFAULT, instantPlaybackPreparation: true } }),
    },
    "@/lib/debrid/playback-preparation": {
      prepareCachedDebridStreams: async (all: unknown) => opened.push(all),
    },
    "@/lib/player/playback-clock": { getPlaybackPosition: () => 0, usePlaybackFlag: () => true },
    "@/lib/streams/preflight": {},
  });
  h.run(() => h.exports.NextEpisodePrefetch({ meta, episode, durationSec: 1500 }));
  const openedAtOnce = opened.length;
  await flushPromises();
  return { ran, openedAtOnce, found: pickerCache.peekPickerCache(meta, episode)?.foundImdbId };
}

test("the next episode is prepared again once its title was found", async () => {
  assert.deepEqual(await nextEpisode(rings, { season: 1, episode: 4 }), {
    ran: [FOUND],
    openedAtOnce: 0,
    found: FOUND,
  });
});

test("a next episode with streams of its own keeps its prepared list", async () => {
  assert.deepEqual(await nextEpisode(partly, { season: 1, episode: 1 }), {
    ran: [],
    openedAtOnce: 1,
    found: undefined,
  });
});

test("a movie is prepared by Voyage again once its title was found", async () => {
  pickerCache.clearPickerCache();
  const movie: Meta = { ...rings, type: "movie" };
  pickerCache.setPickerCache(movie, undefined, list as never, "hash");
  const ran: Array<string | null> = [];
  const h = treeHarness("src/components/voyage/voyage-prefetch.tsx", {
    ...searchMocks(ran),
    ...foundTitle,
    "@/lib/debrid/playback-preparation": { prepareCachedDebridStreams: async () => {} },
  });
  h.run(() => h.exports.VoyagePrefetch({ meta: movie }));
  await flushPromises();
  assert.deepEqual(ran, [FOUND]);
  assert.equal(pickerCache.peekPickerCache(movie)?.foundImdbId, FOUND);
});

/** The id a list refreshed in the player is stored under. */
async function refreshedUnder(meta: Meta, episode?: PlayEpisode) {
  pickerCache.clearPickerCache();
  const ran: Array<string | null> = [];
  const h = treeHarness("src/components/player/stream-switcher/use-switcher-refresh.ts", {
    ...searchMocks(ran),
    ...foundTitle,
    "@/lib/streams/anime-identity": { buildStreamIdsWithIdentity: async () => [FOUND] },
  });
  h.run(() => h.exports.useSwitcherRefresh({ meta, episode, imdbId: FOUND, active: true }));
  await flushPromises();
  assert.deepEqual(ran, [FOUND]);
  const stored = pickerCache.peekPickerCache(meta, episode);
  assert.ok(stored);
  return stored.foundImdbId;
}

test("a list refreshed in the player is marked with the id the title was found under", async () => {
  assert.equal(await refreshedUnder(rings), FOUND);
  assert.equal(await refreshedUnder(partly, { season: 1, episode: 3 }), FOUND);
  assert.equal(await refreshedUnder(partly, { season: 1, episode: 1 }), undefined);
});

const anyId = {
  manifest: { id: "any", name: "Any", resources: ["stream"], types: ["series"] },
  transportUrl: "https://any.example/manifest.json",
} as unknown as Addon;

test("an addon that takes any id is still asked with the title's own one", async () => {
  const asked = async (imdbByTitle: boolean) => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ streams: [] }));
    }) as typeof fetch;
    try {
      const ids = [`${rings.id}:1:3`, "tt7631058:1:3"];
      const request = { type: "series", ids, imdbByTitle };
      await fetchAddonStreams([anyId, imdbStreams], request, new AbortController().signal);
    } finally {
      globalThis.fetch = original;
    }
    return urls.sort();
  };
  const byImdb = [
    "https://any.example/stream/series/tt7631058:1:3.json",
    "https://streams.example/stream/series/tt7631058:1:3.json",
  ];
  assert.deepEqual(await asked(false), byImdb);
  assert.deepEqual(await asked(true), [
    `https://any.example/stream/series/${rings.id}:1:3.json`,
    ...byImdb,
  ]);
});

/** Runs one stream request over scripted answers; `late` names the id that answers last. */
async function streamsFor(
  addon: Addon,
  request: Parameters<typeof fetchAddonStreams>[1],
  streamsOf: (url: string) => unknown[],
  late?: string,
) {
  const original = globalThis.fetch;
  const urls: string[] = [];
  let answered!: () => void;
  const first = new Promise<void>((resolve) => (answered = resolve));
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (late && url.includes(late)) await first;
    else setTimeout(answered, 20);
    return new Response(JSON.stringify({ streams: streamsOf(url) }));
  }) as typeof fetch;
  try {
    const streams = await fetchAddonStreams([addon], request, new AbortController().signal);
    return { urls: urls.sort(), streams };
  } finally {
    globalThis.fetch = original;
  }
}

const bothIds = {
  type: "series",
  ids: [`${rings.id}:1:3`, "tt7631058:1:3"],
  imdbByTitle: true,
};

test("only the streams that came for the looked-up id are marked for the title checks", async () => {
  const addon = { ...anyId, transportUrl: "https://marks.example/manifest.json" } as Addon;
  const streamsOf = (url: string) => [{ name: url.includes("tt7631058") ? "imdb" : "own", url }];
  const marks = async (request: typeof bothIds) => {
    const { streams } = await streamsFor(addon, request, streamsOf);
    return Object.fromEntries(streams.map((s) => [s.name, s.imdbByTitle]));
  };
  assert.deepEqual(await marks(bothIds), { own: undefined, imdb: true });
  assert.deepEqual(await marks({ ...bothIds, imdbByTitle: false }), { imdb: undefined });
});

test("a stream that comes for the title's own id as well is not marked", async () => {
  for (const [i, late] of [rings.id, "tt7631058"].entries()) {
    const addon = { ...anyId, transportUrl: `https://same${i}.example/manifest.json` } as Addon;
    const same = () => [{ name: "1080p", url: "https://cdn.example/same" }];
    const { streams } = await streamsFor(addon, bothIds, same, late);
    assert.deepEqual(
      streams.map((s) => s.imdbByTitle),
      [undefined],
      `${late} answers last`,
    );
  }
});

test("an addon with types of its own is asked with the title's own id as well", async () => {
  const at = (host: string) =>
    ({
      manifest: { id: host, name: host, resources: ["stream"], types: ["anime"] },
      transportUrl: `https://${host}.example/manifest.json`,
    }) as unknown as Addon;
  const streamsOf = (url: string) => [{ name: url.includes("tt7631058") ? "imdb" : "own", url }];
  const both = await streamsFor(at("own-types"), bothIds, streamsOf);
  assert.deepEqual(both.urls, [
    `https://own-types.example/stream/anime/${rings.id}:1:3.json`,
    "https://own-types.example/stream/anime/tt7631058:1:3.json",
  ]);
  assert.deepEqual(Object.fromEntries(both.streams.map((s) => [s.name, s.imdbByTitle])), {
    own: undefined,
    imdb: true,
  });
  const one = await streamsFor(at("one-id"), { ...bothIds, imdbByTitle: false }, streamsOf);
  assert.deepEqual(one.urls, ["https://one-id.example/stream/anime/tt7631058:1:3.json"]);
});

test("an own id that starts like an IMDb one does not take the place of the IMDb id", async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response("", { status: 404 });
  }) as typeof fetch;
  try {
    const request = { type: "series", ids: ["ttv:5:1:3", "tt7631058:1:3"], imdbByTitle: true };
    await fetchAddonStreams([imdbStreams], request, new AbortController().signal);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(urls.sort(), [
    "https://streams.example/stream/series/tt7631058:1:3.json",
    "https://streams.example/stream/series/ttv:5:1:3.json",
  ]);
});

test("an addon asked with both ids only counts as failed when neither brought streams", async () => {
  const own = `${rings.id}:1:3`;
  const ownTypes = {
    manifest: { ...anyId.manifest, id: "own-types-failing", types: ["anime"] },
    transportUrl: "https://own-types-failing.example/manifest.json",
  } as unknown as Addon;
  const search = async (addon: Addon, failing: string, other: unknown[], failsLast: boolean) => {
    const original = globalThis.fetch;
    let answered!: () => void;
    const first = new Promise<void>((resolve) => (answered = resolve));
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const fails = String(input).includes(failing);
      if (fails === failsLast) await first;
      else setTimeout(answered, 20);
      return fails
        ? new Response("", { status: 500 })
        : new Response(JSON.stringify({ streams: other }));
    }) as typeof fetch;
    let failures: unknown;
    try {
      await fetchAddonStreams(
        [addon],
        { type: "series", ids: [own, "tt7631058:1:3"], imdbByTitle: true },
        new AbortController().signal,
        undefined,
        (progress) => (failures = progress.failures?.map((failure) => failure.id)),
      );
    } finally {
      globalThis.fetch = original;
    }
    return failures;
  };
  const streams = [{ name: "1080p", url: "https://cdn.example/1" }];
  for (const addon of [anyId, ownTypes]) {
    const { id } = addon.manifest;
    for (const failing of [own, "tt7631058"]) {
      for (const failsLast of [false, true]) {
        const label = `${id}: ${failing} fails ${failsLast ? "last" : "first"}`;
        assert.equal(await search(addon, failing, streams, failsLast), undefined, label);
        assert.deepEqual(await search(addon, failing, [], failsLast), [id], label);
      }
    }
  }
});

test("an id the addon does not know is no failure when it answered the other one", async () => {
  const own = `${rings.id}:1:3`;
  const failed = async (ownStatus: number, imdbStatus: number) => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const status = String(input).includes(own) ? ownStatus : imdbStatus;
      if (status === 0) throw new TypeError("offline");
      return new Response(status === 200 ? JSON.stringify({ streams: [] }) : "", { status });
    }) as typeof fetch;
    let failures: unknown;
    try {
      await fetchAddonStreams(
        [anyId],
        { type: "series", ids: [own, "tt7631058:1:3"], imdbByTitle: true },
        new AbortController().signal,
        undefined,
        (progress) => (failures = progress.failures?.map((failure) => failure.code)),
      );
    } finally {
      globalThis.fetch = original;
    }
    return failures;
  };
  assert.equal(await failed(404, 200), undefined);
  assert.equal(await failed(200, 404), undefined);
  assert.deepEqual(await failed(404, 404), ["http"]);
  assert.deepEqual(await failed(500, 200), ["http"]);
  assert.deepEqual(await failed(404, 0), ["unreachable"], "the real failure is told");
  assert.deepEqual(await failed(0, 404), ["unreachable"], "the real failure is told");
});

test("an addon that writes its id prefix as text does not stop the search of the others", async () => {
  const text = {
    manifest: { ...anyId.manifest, id: "text", idPrefixes: "mx:" },
    transportUrl: "https://text.example/manifest.json",
  } as unknown as Addon;
  const entry = {
    manifest: {
      ...anyId.manifest,
      id: "entry",
      resources: [{ name: "stream", types: ["series"], idPrefixes: "mx:" }],
    },
    transportUrl: "https://entry.example/manifest.json",
  } as unknown as Addon;
  const original = globalThis.fetch;
  const asked = async (id: string) => {
    const hosts: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      hosts.push(new URL(String(input)).hostname);
      return new Response(JSON.stringify({ streams: [] }));
    }) as typeof fetch;
    try {
      const request = { type: "series", ids: [id] };
      await fetchAddonStreams([imdbStreams, text, entry], request, new AbortController().signal);
    } finally {
      globalThis.fetch = original;
    }
    return hosts.sort();
  };
  assert.deepEqual(await asked("tt7631058:1:3"), ["streams.example"]);
  assert.deepEqual(await asked("mx:507:1:3"), ["entry.example", "text.example"]);
  for (const addon of [text, entry]) {
    assert.equal(addonsModule.addonAccepts(addon, "stream", "series", "mx:1"), true);
    assert.equal(addonsModule.addonAccepts(addon, "stream", "series", "tt1"), false);
  }
});
