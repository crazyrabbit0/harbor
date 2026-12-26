// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import * as addonsModule from "../src/lib/addons.ts";
import type { Addon } from "../src/lib/addons.ts";
import * as cache from "../src/lib/cache.ts";
import * as cinemeta from "../src/lib/cinemeta.ts";
import * as addonDetect from "../src/lib/streams/addon-detect.ts";
import { fetchAddonStreams } from "../src/lib/streams/addons.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import * as pluginModule from "../src/lib/streams/plugins/addon.ts";
import * as catalogueBase from "../src/lib/streams/plugins/extension/catalogue-base.ts";
import * as pluginDetail from "../src/lib/streams/plugins/extension/detail.ts";
import * as streamIds from "../src/lib/streams/stream-ids.ts";
import * as titleLookup from "../src/lib/streams/title-imdb-lookup.ts";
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
    "./picker-utils": { cinemetaImdbFallback: async () => null },
  });
  return {
    asked,
    render: (meta: Meta, addons: Addon[] | null) =>
      h.run(() => h.exports.useImdbId(meta, undefined, addons)),
    answer: async (id: string | null, which = 0) => {
      open.splice(which, 1)[0]?.(id);
      await flushPromises();
    },
  };
}

test("a title no addon can stream is held until its name lookup answers", async () => {
  const h = imdbHook();
  assert.equal(h.render(rings, null).pending, false, "nothing to decide before the addons load");
  assert.deepEqual(h.asked, []);
  assert.equal(h.render(rings, [imdbStreams]).pending, true);
  assert.deepEqual(h.asked, [["series", RINGS, "2022"]]);
  await h.answer("tt7631058");
  const found = { id: "tt7631058", verified: false, pending: false };
  assert.deepEqual(h.render(rings, [imdbStreams]), found);
  assert.deepEqual(h.render(rings, [imdbStreams]), found);
  assert.equal(h.asked.length, 1, "one search per title");
});

test("a title without a match is released with no id", async () => {
  const h = imdbHook();
  h.render(rings, [imdbStreams]);
  await h.answer(null);
  assert.deepEqual(h.render(rings, [imdbStreams]), { id: null, verified: false, pending: false });
});

test("a title its own addon streams is not held or searched for", () => {
  const h = imdbHook();
  assert.equal(h.render(rings, [imdbStreams, mxStreams]).pending, false);
  assert.deepEqual(h.asked, []);
});

test("an answer for the previous title is not used for the next one", async () => {
  const h = imdbHook();
  h.render(rings, [imdbStreams]);
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  assert.equal(h.render(next, [imdbStreams]).pending, true);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(next, [imdbStreams]), { id: null, verified: false, pending: true });
  await h.answer("tt9");
  assert.equal(h.render(next, [imdbStreams]).id, "tt9");
});

test("a late answer for the previous title does not reopen the lookup of the next one", async () => {
  const h = imdbHook();
  h.render(rings, [imdbStreams]);
  const next = { ...rings, id: "mx:9:other", name: "Other" };
  h.render(next, [imdbStreams]);
  await h.answer("tt9", 1);
  await h.answer("tt7631058");
  assert.deepEqual(h.render(next, [imdbStreams]), { id: "tt9", verified: false, pending: false });
});

test("an IMDb title resolves to itself at once", () => {
  const h = imdbHook();
  const meta = { ...rings, id: "tt7631058" };
  h.render(meta, [imdbStreams]);
  assert.deepEqual(h.render(meta, [imdbStreams]), {
    id: "tt7631058",
    verified: true,
    pending: false,
  });
  assert.deepEqual(h.asked, []);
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
  const inits: unknown[] = [];
  const timers = new Map<number, { ms: number; run: () => void }>();
  let timerId = 0;
  const api = loadModule(
    "src/lib/streams/title-imdb-lookup.ts",
    {
      "@/lib/cache": cache,
      "@/lib/cinemeta": cinemeta,
      "@/lib/safe-fetch": {
        safeFetch: (url: string, init?: unknown) => {
          urls.push(url);
          inits.push(init);
          return reply(url);
        },
      },
      "./addon-detect": addonDetect,
      "./plugins/extension/catalogue-base": catalogueBase,
      "./plugins/extension/detail": pluginDetail,
    },
    {
      AbortSignal: {},
      setTimeout: (run: () => void, ms: number) => (timers.set(++timerId, { ms, run }), timerId),
      clearTimeout: (id: number) => void timers.delete(id),
    },
  );
  return { find: api.findImdbByTitle, urls, inits, timers };
}

const metas = [{ id: "tt7631058", name: RINGS, releaseInfo: "2022-" }];

test("a found title is searched once per session", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058");
  assert.deepEqual(s.urls, [
    `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(RINGS)}.json`,
  ]);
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
    assert.ok(ms <= 6_000);
    run();
  }
  assert.equal(await result, null);
  reply({ ok: true, json: async () => ({ metas }) });
  await flushPromises();
  assert.equal(await s.find("series", RINGS, "2022"), "tt7631058", "the late answer still counts");
  assert.equal(s.urls.length, 1);
});

test("a search leaves no timer behind and can share one request with another view", async () => {
  const s = titleSearch(async () => ({ ok: true, json: async () => ({ metas }) }));
  await s.find("series", RINGS, "2022");
  assert.equal(s.timers.size, 0);
  assert.deepEqual(s.inits, [undefined], "safeFetch only shares a request that has no signal");
});

function pipelineInput(imdbId: string | null, addons: Addon[]) {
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
  const episode = { season: 1, episode: 3 };
  return api.buildEpisodePipelineInput({
    meta: rings,
    episode,
    imdbId,
    streamIds: streamIds.buildStreamIds(rings.id, episode, imdbId),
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

test("an addon that takes any id is still asked with the title's own one", async () => {
  const anyId = {
    manifest: { id: "any", name: "Any", resources: ["stream"], types: ["series"] },
    transportUrl: "https://any.example/manifest.json",
  } as unknown as Addon;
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
