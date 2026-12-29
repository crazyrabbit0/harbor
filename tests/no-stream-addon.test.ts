import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as addonResources from "../src/lib/addon-resources.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import * as exhausted from "../src/views/play-picker/exhausted-words.ts";
import { hookHarness } from "./helpers/hook-harness.ts";
import { ofType, treeHarness } from "./helpers/tree-render.ts";

const page = Object.assign(new EventTarget(), {
  location: { hostname: "harbor.local" },
  setTimeout: () => 0,
  clearTimeout() {},
  setInterval: () => 0,
  clearInterval() {},
  requestAnimationFrame: () => 1,
  cancelAnimationFrame() {},
});
(globalThis as any).window = page;

const made = (id: string, resources: string[] = ["stream"]) => ({
  transportUrl: `https://${id}.example/manifest.json`,
  manifest: { id, name: id, version: "1", types: ["movie"], resources },
});
type Addon = ReturnType<typeof made>;

/** What each account answers (null: it does not) and which manifests can be read. */
let accounts: Record<string, Addon[] | null> = {};
let readable: Addon[] = [];
let answering: Promise<unknown> = Promise.resolve();
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const url = decodeURIComponent(String(input));
  if (url.includes("addonCollectionGet")) {
    const { authKey } = JSON.parse(String(init?.body));
    await answering;
    const addons = accounts[authKey];
    return addons ? Response.json({ result: { addons } }) : new Response("", { status: 503 });
  }
  const found = readable.find((a) => url.includes(a.transportUrl));
  return found ? Response.json(found.manifest) : new Response("", { status: 503 });
}) as typeof fetch;

const addonsModule = await import("../src/lib/addons.ts");
const addonStore = await import("../src/lib/addon-store.ts");
const reorder = await import("../src/lib/addons-store/reorder.ts");
const addonDetect = await import("../src/lib/streams/addon-detect.ts");
const addonPriority = await import("../src/lib/streams/addon-priority.ts");

const MISSING = { none: true, unread: false };
const THERE = { none: false, unread: false };
const UNREAD = { none: false, unread: true };
const turn = () => new Promise((next) => setTimeout(next));

const storeHere = (owner: string, ...list: object[]) =>
  localStorage.setItem(
    `harbor.installed-addons.${owner}`,
    JSON.stringify(list.map((a, i) => ({ id: `stored-${i}`, installedAt: 1, ...a }))),
  );
const active = (id: string) => {
  const profiles = ["one", "two"].map((name) => ({ id: name, name, isPrimary: name === "one" }));
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: id, profiles }));
};

const open: { unmount: () => void }[] = [];

/** Opens the picker and gives what it knows of the addons, now and later. */
async function opens(first: string | null, plugins: object[] = []) {
  let who = first;
  const h = hookHarness(
    "src/views/play-picker/use-addons.ts",
    "run",
    {
      "@/lib/addon-resources": addonResources,
      "@/lib/addons": addonsModule,
      "@/lib/addon-store": addonStore,
      "@/lib/addons-store/reorder": reorder,
      "@/lib/streams/addon-detect": addonDetect,
      "@/lib/streams/addon-priority": addonPriority,
      "@/lib/streams/plugins": {
        installedStreamPluginsSync: () => plugins,
        loadStreamPlugins: async () => {},
        pluginAddons: () => [],
        pluginListKey: () => "",
        setStreamPluginConfig() {},
        subscribeStreamPluginList: () => () => {},
      },
    },
    { console: { info() {} }, window: page },
  );
  open.push(h);
  h.exports.run = () => h.exports.useAddons(who, { ...DEFAULT, pluginsEnabled: false });
  const settles = async () => {
    for (let i = 0; i < 12; i++) {
      await turn();
      h.render();
    }
  };
  h.render();
  await settles();
  return {
    settles,
    names: () =>
      h
        .render()
        .addons?.map((a: Addon) => a.manifest.id)
        .join(" "),
    knows: () => {
      const { noStreamAddon, unreadAddons } = h.render();
      return { none: noStreamAddon, unread: unreadAddons };
    },
    signsIn: (next: string) => void (who = next),
  };
}

test.afterEach(() => {
  for (const h of open.splice(0)) h.unmount();
});

test.beforeEach(() => {
  localStorage.clear();
  active("one");
  accounts = {};
  readable = [];
  answering = Promise.resolve();
  addonsModule.invalidateUserAddons();
});

test("the lists say whether a stream addon is there, also when they are empty", async () => {
  assert.deepEqual((await opens(null)).knows(), MISSING);
  accounts = { a: [], b: [made("details", ["meta"])], c: [made("details", ["meta"]), made("x")] };
  assert.deepEqual((await opens("a")).knows(), MISSING);
  assert.deepEqual((await opens("b")).knows(), MISSING);
  assert.deepEqual((await opens("c")).knows(), THERE);
  storeHere("one", made("here"));
  assert.deepEqual((await opens("b")).knows(), THERE);
});

test("addons that are never asked for streams do not count as stream addons", async () => {
  accounts = {
    a: [
      { ...made("org.stremio.local"), transportUrl: "http://127.0.0.1:11470/local-addon/m.json" },
      made("app.torbox.stremio"),
      made("aiostatus"),
    ],
  };
  assert.deepEqual((await opens("a")).knows(), MISSING);
});

test("a stream addon that is switched off is installed all the same", async () => {
  accounts = { a: [made("details", ["meta"]), made("streams")] };
  addonStore.setAddonEnabled(made("streams").transportUrl, false);
  const picker = await opens("a");
  assert.equal(picker.names(), "details");
  assert.deepEqual(picker.knows(), THERE);
  storeHere("one", made("streams", ["meta"]));
  assert.deepEqual((await opens("a")).knows(), THERE, "an older copy here does not hide it");
});

test("an installed plugin brings streams, switched on or not", async () => {
  assert.deepEqual((await opens(null, [{ id: "plugin" }])).knows(), THERE);
});

test("an account that does not answer is not one without a stream addon", async () => {
  accounts = { a: null };
  const picker = await opens("a");
  assert.deepEqual(picker.knows(), UNREAD);
  assert.equal(picker.names(), "", "the search goes on with what is here");
});

test("an addon that cannot be read may be a stream addon", async () => {
  storeHere("one", { transportUrl: made("gone").transportUrl });
  assert.deepEqual((await opens(null)).knows(), UNREAD);
  localStorage.removeItem("harbor.installed-addons.one");
  accounts = { a: [made("details", ["meta"]), made("away", [])] };
  assert.deepEqual((await opens("a")).knows(), UNREAD);
  readable = [made("away", ["meta"])];
  assert.deepEqual((await opens("a")).knows(), MISSING);
  readable = [made("away")];
  assert.deepEqual((await opens("a")).knows(), THERE);
});

test("an unread addon matters only when it could be asked for streams", async () => {
  accounts = { a: [made("details", ["meta"]), made("aiostatus", [])] };
  assert.deepEqual((await opens("a")).knows(), MISSING, "a status card never brings any");
  accounts = { b: [made("details", ["meta"]), made("away", [])] };
  addonStore.setAddonEnabled(made("away").transportUrl, false);
  assert.deepEqual((await opens("b")).knows(), THERE, "one that is switched off may bring some");
});

test("an addon that was read and offers nothing is not an unread one", async () => {
  readable = [made("bare", [])];
  accounts = { a: [made("bare", [])] };
  assert.deepEqual((await opens("a")).knows(), MISSING);
  storeHere("one", { transportUrl: made("bare").transportUrl });
  assert.deepEqual((await opens(null)).knows(), MISSING);
});

test("what is known of one account is not said of the next", async () => {
  accounts = { a: [made("details", ["meta"])], b: [made("streams")] };
  const picker = await opens("a");
  assert.deepEqual(picker.knows(), MISSING);
  let tell: (value?: unknown) => void = () => {};
  answering = new Promise((done) => (tell = done));
  picker.signsIn("b");
  assert.equal(picker.names(), undefined, "nor is it searched with their addons");
  await picker.settles();
  assert.equal(picker.names(), undefined);
  assert.deepEqual(picker.knows(), THERE);
  tell();
  await picker.settles();
  assert.equal(picker.names(), "streams");
  assert.deepEqual(picker.knows(), THERE);
});

test("another person's addons are read as soon as they are there", async () => {
  storeHere("one", made("details", ["meta"]));
  storeHere("two", made("streams"));
  const picker = await opens(null);
  assert.deepEqual(picker.knows(), MISSING);
  active("two");
  page.dispatchEvent(new Event("harbor:active-profile-changed"));
  assert.equal(picker.names(), undefined);
  await picker.settles();
  assert.equal(picker.names(), "streams");
  assert.deepEqual(picker.knows(), THERE);
});

test("callers that only want the list still get an empty one from a silent account", async () => {
  accounts = { a: null, b: [made("streams")] };
  assert.deepEqual(await addonsModule.userAddons("a"), []);
  assert.equal(await addonsModule.askUserAddons("a"), null);
  assert.equal((await addonsModule.askUserAddons("b"))?.length, 1);
});

/** The episode that the tests want, on this PC. */
const ownFile = { id: "file-1", path: "C:/films/dune.mkv", title: "Dune" };
const film = { id: "tt1", type: "movie", name: "Dune" };
const found = (n: number, raw = n, more: object = {}) => ({
  picker: {
    all: Array.from({ length: n }, () => ({ addonId: "one", cached: {}, inLibrary: {} })),
    primary: null,
  },
  raw: { addon: Array.from({ length: raw }, () => ({})), library: [{}].slice(raw ? 0 : 1) },
  rejected: [],
  ...more,
});

type Picks = {
  known?: object;
  result?: object | null;
  debrids?: object[];
  own?: object[];
  tried?: number;
  autoPlay?: boolean;
  queried?: string[];
  intent?: "play" | "download";
};

/** The real picker page, with its parts as named elements. */
function picker(p: Picks) {
  const quiet = () => {};
  const h = treeHarness(
    "src/views/play-picker.tsx",
    {
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/components/addon-logo": { resolveAddonLogo: () => null },
      "@/lib/torrent/stremio-stream": { torrentsDisabled: () => false },
      "@/lib/auth": { useAuth: () => ({ authKey: null }) },
      "@/lib/debrid/registry": { useDebridClients: () => p.debrids ?? [] },
      "@/lib/debrid/playback-preparation": { cachedDebridPreparationSignature: () => "" },
      "@/lib/together/provider": {
        useTogether: () => ({ snapshot: { state: "idle" }, wasInvitedTo: () => false }),
      },
      "@/lib/streams/mode": { filterStreamsByMode: (list: unknown[]) => list },
      "@/lib/streams/addon-detect": { isAddonRanked: () => false },
      "@/lib/logo": { peekCachedLogo: () => undefined },
      "@/lib/playback-history": { readPlayback: () => null },
      "@/lib/season-lock": { readSeasonLock: () => null },
      "@/lib/settings": { useSettings: () => ({ settings: DEFAULT, update: quiet }) },
      "@/lib/view": { useViewActions: () => ({}), useScrollMemory: quiet },
      "@/lib/skip-intro": { prefetchSegments: quiet },
      "@/lib/use-window-fullscreen": { useWindowFullscreen: () => false },
      "@/lib/profiles": { useActiveKid: () => null },
      "@/lib/streams/anime-identity": { animeAbsoluteFromStreamIds: () => null },
      "@/lib/local-library/versions": { findLocalMovieVersions: () => p.own ?? [] },
      "@/lib/download/downloads-store": { completedDownloadFor: async () => null },
      "@/lib/player/live-src": { isLivePlaybackSrc: () => false },
      "./play-picker/exhausted-words": exhausted,
      "./play-picker/picker-utils": {
        normalizeLangCode: (code: string) => code,
        isEngineWarmingError: () => false,
        hasCachedMarker: () => false,
        hasUncachedMarker: () => false,
        addonFailureLabel: () => "",
        orderByAddonNative: (list: unknown[]) => list,
        streamMatchesLangs: () => true,
      },
      "./play-picker/use-pick-handler": {
        usePickHandler: (input: { setAutoExhausted: (gaveUp: boolean) => void }) => {
          if (p.tried) input.setAutoExhausted(true);
          return {};
        },
      },
      "./play-picker/use-auto-candidates": {
        useAutoCandidates: () => Array.from({ length: p.tried ?? 0 }),
      },
      "./play-picker/use-auto-fire": { useAutoFire: quiet },
      "./play-picker/use-room-invite": { useRoomInvite: () => ({}) },
      "./play-picker/use-browse-addons": { useBrowseAddons: () => "the addons" },
      "./play-picker/use-addons": {
        useAddons: () => ({ addons: [], noStreamAddon: false, unreadAddons: false, ...p.known }),
      },
      "./play-picker/use-anime-alt-titles": { useAnimeAltTitles: () => null },
      "./play-picker/use-imdb-id": { useImdbId: () => ({ id: "tt1", verified: true }) },
      "./play-picker/use-stream-ids": { useStreamIds: () => ["tt1"] },
      "./play-picker/use-pipeline-result": {
        usePipelineResult: () => ({
          result: p.result === undefined ? found(0) : p.result,
          loading: false,
          pipelineDone: true,
          addonQuorum: { queriedAddonIds: p.queried ?? [] },
          setResolveError: quiet,
        }),
      },
    },
    { lenient: true, globals: { window: page } },
  );
  const props = { meta: film, autoPlay: p.autoPlay, intent: p.intent };
  h.render({ type: h.exports.PlayPicker, props });
  const tree = h.render({ type: h.exports.PlayPicker, props });
  const one = (name: string) => ofType(tree, name)[0]?.props;
  return {
    popup: one("AutoExhaustedModal"),
    noSources: !!one("NoSourcesConfiguredModal"),
    ladder: one("PickerEmptyLadder"),
    files: one("LocalStreamList")?.entries.length,
  };
}

const oneAddon = { known: { addons: [made("one")] }, queried: ["one"] };

test("the picker hands its popup and its list what was tried, what came and what is missing", () => {
  const result = found(3, 4, { addonErrors: [{ name: "One" }, { name: "One" }, { name: "Two" }] });
  const known = { addons: [made("one")], noStreamAddon: true, unreadAddons: true };
  const page = picker({ autoPlay: true, known, result: { ...result, picker: found(0).picker } });
  assert.deepEqual(page.popup.outcome, {
    tried: 0,
    found: 0,
    rawCount: 5,
    down: ["One", "Two"],
    unread: true,
    addonCount: 0,
    debridCount: 0,
    noStreamAddon: true,
  });
  assert.equal(page.popup.onBrowseAddons, "the addons");
  const some = picker({ autoPlay: true, ...oneAddon, result, debrids: [{ slug: "tb" }] });
  assert.equal(some.popup.outcome.found, 3);
  assert.equal(some.popup.outcome.addonCount, 1);
  assert.equal(some.popup.outcome.debridCount, 1);
  assert.equal(picker({ autoPlay: true, ...oneAddon, result, tried: 2 }).popup.outcome.tried, 2);
  const { ladder } = picker({ known: { ...known, unreadAddons: false }, queried: ["one", "two"] });
  assert.equal(ladder.addonCount, 2, "those that were asked, not those that are there");
  assert.equal(ladder.noStreamAddon, true);
  assert.equal(ladder.unreadAddons, false);
  assert.equal(ladder.onBrowseAddons, "the addons");
});

test("a search that broke off is not one that found nothing", () => {
  assert.equal(picker({ ...oneAddon }).ladder.unreadAddons, false);
  assert.equal(picker({ ...oneAddon, result: null }).ladder.unreadAddons, true);
  assert.equal(picker({ known: { addons: null } }).ladder.unreadAddons, true);
});

test("no window about missing sources covers an own file", () => {
  for (const setup of [{}, { autoPlay: true }, { autoPlay: true, ...oneAddon }]) {
    const page = picker({ ...setup, own: [ownFile] });
    assert.deepEqual([page.noSources, !!page.popup, page.files], [false, false, 1]);
  }
  const more = picker({ autoPlay: true, ...oneAddon, own: [ownFile], result: found(2) });
  assert.ok(more.popup, "there is more to pick from");
  assert.ok(picker({ intent: "download", own: [ownFile] }).noSources, "an own file is no download");
});

test("the window about no sources waits until every addon could be read", () => {
  assert.equal(picker({}).noSources, true);
  assert.equal(picker({ known: { unreadAddons: true } }).noSources, false);
  assert.equal(picker({ known: { addons: null } }).noSources, false);
  assert.equal(picker({ debrids: [{ slug: "tb" }] }).noSources, false);
});

/** The dialogs that Big Picture opens, with what it hands them. */
function dialogsOf(own: object = {}, tried = 0): [string, any][] {
  const s = {
    streams: [],
    total: 0,
    localFiles: [],
    homeServerCopies: [],
    homeServerConnections: [],
    homeServerItems: [],
    result: found(0),
    addons: [],
    debrids: [],
    addonQuorum: { queriedAddonIds: [] },
    noStreamAddon: false,
    unreadAddons: false,
    ...own,
  };
  const h = treeHarness(
    "src/views/big-picture/bp-streams.tsx",
    {
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/hooks/use-media-server-health": { useMediaServerHealth: () => ({}) },
      "@/views/play-picker/exhausted-words": exhausted,
      "./bp-back": { pushBpBack() {} },
      "./bp-i18n": { useBpT: () => (key: string) => key },
      "./use-bp-page-modal": { useBpPageModal: () => () => {} },
      "./use-bp-streams": { useBpStreams: () => s },
      "./use-bp-stream-play": {
        useBpStreamPlay: () => ({ autoExhausted: true, autoTriedCount: tried }),
      },
    },
    { lenient: true, globals: { window: page } },
  );
  const tree = h.render({ type: h.exports.BpStreams, props: { meta: film, onClose() {} } });
  return ["BpAutoExhaustedDialog", "BpNoSourcesDialog"].flatMap((name) =>
    ofType(tree, name).map((el): [string, any] => [name, el.props]),
  );
}

test("Big Picture hands its dialog what was tried, what came and what is missing", () => {
  const [[, { outcome }]] = dialogsOf(
    {
      result: found(3, 4, { addonErrors: [{ name: "One" }, { name: "One" }, { name: "Two" }] }),
      debrids: [{}],
      addonQuorum: { queriedAddonIds: ["one", "two"] },
      noStreamAddon: true,
      unreadAddons: true,
    },
    2,
  );
  assert.deepEqual(outcome, {
    tried: 2,
    found: 3,
    rawCount: 5,
    down: ["One", "Two"],
    unread: true,
    addonCount: 2,
    debridCount: 1,
    noStreamAddon: true,
  });
});

test("Big Picture covers no own copy with a dialog about missing sources", () => {
  const names = (more: object) => dialogsOf(more).map(([name]) => name);
  assert.deepEqual(names({}), ["BpAutoExhaustedDialog"]);
  assert.deepEqual(names({ noSources: true }), ["BpNoSourcesDialog"]);
  for (const own of [{ localFiles: [ownFile] }, { homeServerCopies: [{ key: "copy" }] }]) {
    assert.deepEqual(names(own), []);
    assert.deepEqual(names({ ...own, noSources: true }), []);
    const more = names({ ...own, result: found(1) });
    assert.deepEqual(more, ["BpAutoExhaustedDialog"], "there is more to pick from");
  }
});

test("Big Picture learns from the addons whether one brings streams", () => {
  for (const known of [
    { noStreamAddon: true, unreadAddons: false },
    { noStreamAddon: false, unreadAddons: true },
  ]) {
    const h = treeHarness(
      "src/views/big-picture/use-bp-streams.ts",
      {
        "@/lib/settings": { useSettings: () => ({ settings: {} }) },
        "@/lib/auth": { useAuth: () => ({}) },
        "@/lib/debrid/registry": { useDebridClients: () => [] },
        "@/lib/media-server/index-store": { mediaServerItems: () => new Promise(() => {}) },
        "@/lib/together/provider": { useTogether: () => ({ snapshot: {} }) },
        "@/views/play-picker/use-addons": { useAddons: () => ({ addons: [], ...known }) },
        "@/views/play-picker/use-anime-alt-titles": { useAnimeAltTitles: () => null },
        "@/views/play-picker/use-imdb-id": { useImdbId: () => ({ id: null }) },
        "@/views/play-picker/use-stream-ids": { useStreamIds: () => null },
        "@/views/play-picker/use-pipeline-result": { usePipelineResult: () => ({}) },
        "./bp-stream-filters": { useBpStreamFilters: () => ({ total: 0 }) },
      },
      { lenient: true },
    );
    const { noStreamAddon, unreadAddons, noSources } = h.run(() =>
      h.exports.useBpStreams({ meta: film }),
    );
    const learned = { noStreamAddon, unreadAddons, noSources };
    const empty = !known.unreadAddons;
    assert.deepEqual(learned, { ...known, noSources: empty }, "an unread list is not an empty one");
  }
});
