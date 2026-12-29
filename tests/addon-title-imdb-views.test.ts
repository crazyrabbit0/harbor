// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import * as addonResources from "../src/lib/addon-resources.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { flushPromises } from "./helpers/hook-harness.ts";
import { treeHarness } from "./helpers/tree-render.ts";

const meta: Meta = { id: "mx:507:show", type: "series", name: "Show" };
const episode = { season: 1, episode: 2 };
const installed = [{ manifest: { id: "a", name: "A" }, transportUrl: "https://a.example" }];

/** A module whose components are named elements and whose functions answer null. */
const quiet = new Proxy(
  {},
  {
    get: (_target, key) => {
      if (key === "__esModule") return true;
      return /^[A-Z]/.test(String(key)) ? String(key) : () => null;
    },
  },
);

/** Runs one view or hook from source; every import that is not listed is quiet. */
function view(file: string, known: Record<string, unknown>, settings = {}) {
  const mocks: Record<string, unknown> = {
    "@/lib/addon-resources": addonResources,
    "@/lib/auth": { useAuth: () => ({ authKey: "k" }) },
    "@/lib/debrid/registry": { useDebridClients: () => [] },
    "@/lib/i18n": { useT: () => (key: string) => key },
    "@/lib/settings": { useSettings: () => ({ settings: { ...DEFAULT, ...settings } }) },
    "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
    "@/lib/view": { useView: () => ({}), useViewActions: () => ({}) },
    ...known,
  };
  const all = new Proxy(mocks, {
    has: () => true,
    get: (target, key) => target[String(key)] ?? quiet,
  });
  return treeHarness(file, all, {
    globals: { window: { setTimeout: () => 1, clearTimeout() {}, addEventListener() {} } },
    deferLazy: true,
  });
}

/** The hooks behind a stream list under each of the paths they are imported by. */
const listHooks = (hooks: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(hooks).flatMap(([file, module]) => [
      [`./play-picker/${file}`, module],
      [`@/views/play-picker/${file}`, module],
    ]),
  );

const stopped = new Error("the view got as far as its stream ids");

/** What a view hands to its lookup and to its stream ids, which is as far as it runs. */
function handedOver(file: string, name: string, props: object, settings = {}, addons = installed) {
  const seen: { addons?: unknown; episode?: unknown; pending?: unknown } = {};
  const h = view(
    file,
    {
      "@/lib/player/playback-clock": { usePlaybackFlag: () => false },
      "@/lib/streams/plugins": {
        isPluginAddon: (a: { transportUrl: string }) => a.transportUrl.startsWith("harbor-plugin:"),
      },
      ...listHooks({
        "use-addons": { useAddons: () => ({ addons }) },
        "use-imdb-id": {
          useImdbId: (_meta: unknown, _key: unknown, list: unknown, at: unknown) => {
            Object.assign(seen, { addons: list, episode: at });
            return { id: null, verified: false, pending: true };
          },
        },
        "use-stream-ids": {
          useStreamIds: (_meta: unknown, _episode: unknown, _id: unknown, pending: unknown) => {
            seen.pending = pending;
            throw stopped;
          },
        },
      }),
    },
    settings,
  );
  assert.throws(
    () => h.run(() => h.exports[name](props)),
    (error: unknown) => error === stopped,
  );
  return seen;
}

const LISTS: Array<[string, string, string]> = [
  ["the picker", "src/views/play-picker.tsx", "PlayPicker"],
  ["Big Picture", "src/views/big-picture/use-bp-streams.ts", "useBpStreams"],
  ["the episode panel", "src/components/player/episode-panel/streams-view.tsx", "StreamsView"],
  ["the next episode", "src/views/player/next-episode-prefetch.tsx", "NextEpisodePrefetch"],
];

for (const [label, file, name] of LISTS) {
  test(`${label} has a title looked up for its episode and waits for the answer`, () => {
    assert.deepEqual(handedOver(file, name, { meta, episode }), {
      addons: installed,
      episode,
      pending: true,
    });
  });
}

test("the Voyage preparation looks a title up for the addons it will ask", () => {
  const plugin = { manifest: { id: "p", name: "P" }, transportUrl: "harbor-plugin://p" };
  const asked = (pluginsBackground: boolean) =>
    handedOver(
      "src/components/voyage/voyage-prefetch.tsx",
      "VoyagePrefetch",
      { meta },
      { pluginsBackground },
      [plugin, ...installed],
    ).addons;
  assert.deepEqual(asked(false), installed);
  assert.deepEqual(asked(true), [plugin, ...installed]);
});

/** What Big Picture offers beside its streams and how many addons it says it waits for. */
async function bigPicture(verified: boolean, ids: string[] | null, id = meta.id) {
  const asked: { file?: unknown; server?: unknown } = {};
  const addons = [
    { manifest: { id: "a", resources: ["stream"] } },
    { manifest: { id: "c", resources: ["catalog"] } },
  ];
  const h = view("src/views/big-picture/use-bp-streams.ts", {
    "@/lib/local-library/versions": {
      findLocalEpisodeVersions: (_s: number, _e: number, _tmdb: unknown, imdb: unknown) => {
        asked.file = imdb;
        return [];
      },
    },
    "@/lib/media-server/index-store": { mediaServerItems: async () => [] },
    "@/lib/media-server/connections": { mediaServerConnections: () => [] },
    "@/lib/media-server/selectors": {
      matchingServerItems: (_items: unknown, identity: { imdbId?: string }) => {
        asked.server = identity.imdbId;
        return [];
      },
      serverPlayableCopies: () => [],
    },
    "./bp-stream-filters": { useBpStreamFilters: () => ({ total: 0 }) },
    ...listHooks({
      "use-addons": { useAddons: () => ({ addons }) },
      "use-imdb-id": { useImdbId: () => ({ id: "tt9", verified, pending: false }) },
      "use-stream-ids": { useStreamIds: () => ids },
      "use-pipeline-result": { usePipelineResult: () => ({ pipelineDone: false }) },
    }),
  });
  const render = () => h.run(() => h.exports.useBpStreams({ meta: { ...meta, id }, episode }));
  const { pendingAddonCount } = render();
  await flushPromises();
  return { ...asked, pendingAddonCount, serversLoaded: render().homeServersLoaded };
}

test("Big Picture offers no file and no home-server copy under a guessed IMDb id", async () => {
  const known = await bigPicture(true, []);
  assert.deepEqual([known.file, known.server], ["tt9", "tt9"]);
  const guessed = await bigPicture(false, []);
  assert.deepEqual([guessed.file, guessed.server], [undefined, undefined]);
  assert.equal(guessed.serversLoaded, true, "it does not wait for a copy it never asked for");
  const byTmdb = await bigPicture(false, [], "tmdb:tv:7");
  assert.deepEqual(
    [byTmdb.file, byTmdb.server],
    [null, undefined],
    "its TMDB id still finds files",
  );
});

test("Big Picture counts the addons it waits for only once they are asked", async () => {
  assert.equal((await bigPicture(false, null)).pendingAddonCount, 0);
  assert.equal((await bigPicture(false, ["tt9:1:2"])).pendingAddonCount, 1);
});

test("the picker offers no local file under a guessed IMDb id", () => {
  const under = (verified: boolean, id = meta.id) => {
    const looked: unknown[] = [];
    const h = view("src/views/play-picker.tsx", {
      "@/lib/local-library/versions": {
        findLocalEpisodeVersions: (_s: number, _e: number, _tmdb: unknown, imdb: unknown) => {
          looked.push(imdb);
          return [];
        },
      },
      "@/lib/download/downloads-store": { completedDownloadFor: async () => null },
      ...listHooks({
        "use-addons": { useAddons: () => ({ addons: installed }) },
        "use-imdb-id": { useImdbId: () => ({ id: "tt9", verified, pending: false }) },
        "use-stream-ids": { useStreamIds: () => null },
        "use-anime-alt-titles": {
          useAnimeAltTitles: () => {
            throw stopped;
          },
        },
      }),
    });
    assert.throws(
      () => h.run(() => h.exports.PlayPicker({ meta: { ...meta, id }, episode })),
      (error: unknown) => error === stopped,
    );
    return looked;
  };
  assert.deepEqual(under(true), ["tt9"]);
  assert.deepEqual(under(false), []);
  assert.deepEqual(under(false, "tmdb:tv:7"), [null], "its TMDB id still finds files");
});
