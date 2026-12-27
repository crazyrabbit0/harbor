// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { elfProductFor } from "../src/lib/addons-store/elfhosted.ts";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { parseKitsuId } from "../src/lib/providers/kitsu.ts";
import { splitFranchiseDisplaySeason } from "../src/lib/streams/anime-identity-core.ts";
import * as exhausted from "../src/views/play-picker/exhausted-words.ts";
import { all, treeHarness } from "./helpers/tree-render.ts";

const meta = { id: "tt1", type: "movie", name: "Dune" };
const NONE = "No stream addon is installed.";
const UNASKED = "No addon in use can find sources for this title.";
const LIKELY = "Often it is one of these:";
const BROWSE = "Browse addons";
const keys = new Set<string>();
const t = (key: string, vars: object = {}) => {
  for (const [, value] of key.matchAll(/\{(\w+)\}/g)) assert.ok(value in vars, key);
  keys.add(key);
  return key;
};

/** Who looks, on what and which pages they opened. */
const who = { kid: null as object | null, locked: false, hidden: true, tv: false };
let opened: string[] = [];
const as = (some: Partial<typeof who>, run: () => void) => {
  const before = { ...who };
  Object.assign(who, some);
  try {
    run();
  } finally {
    Object.assign(who, before);
  }
};

type Reads = { file: string; name: string; props: object; known?: Record<string, unknown> };

/** What a person reads on one screen and may press there, in the desktop app unless told otherwise. */
function read({ file, name, props, known }: Reads, press?: string, desktop = true) {
  const mocks: Record<string, any> = {
    "@/lib/i18n": { useT: () => t },
    "@/lib/providers/kitsu": { parseKitsuId },
    "@/lib/streams/anime-identity-core": { splitFranchiseDisplaySeason },
    "@/lib/view": {
      useViewActions: () => ({
        goBack() {},
        setView: (view: string) => opened.push(view),
        openSettings() {},
      }),
    },
    "@/lib/parental": {
      useParental: () => ({ locked: who.locked, hiddenTabs: { addons: who.hidden } }),
    },
    "@/lib/profiles": { useActiveKid: () => who.kid },
    "@/lib/big-picture": { exitBigPicture: () => opened.push("out of Big Picture") },
    "@/lib/sfx": { SFX: { click() {}, close() {} } },
    "./bp-back": { pushBpBack() {} },
    "./bp-i18n": { useBpT: () => t },
    "./bp-logic": { bpTvShell: () => who.tv },
    "./use-bp-focus": { currentBpFocus: () => null, setBpFocus() {} },
    "./exhausted-words": exhausted,
    "@/views/play-picker/exhausted-words": exhausted,
    "./picker-utils": { groupRejections: () => [] },
    "./source-outages": { SourceOutages: () => null },
    ...known,
  };
  const h = treeHarness(`src/views/${file}`, mocks, {
    lenient: true,
    globals: {
      window: desktop ? { __TAURI_INTERNALS__: {} } : {},
      document: { querySelector: () => null },
      localStorage: { getItem: () => null },
    },
  });
  const browse = h.load("src/views/play-picker/use-browse-addons.ts", mocks);
  mocks["./use-browse-addons"] = mocks["@/views/play-picker/use-browse-addons"] = browse;
  mocks["./empty-states"] = h.load("src/views/play-picker/empty-states.tsx", mocks);
  const tree = treeHarness(`src/views/${file}`, mocks, {
    lenient: true,
    globals: {
      window: desktop ? { __TAURI_INTERNALS__: {} } : {},
      document: { querySelector: () => null },
      localStorage: { getItem: () => null },
    },
  });
  const page = tree.render({ type: tree.exports[name], props });
  const pressable = all(page).filter((el) => el.type === "button");
  if (press) {
    const button = pressable.find((el) => words(el).includes(press));
    assert.ok(button, `no button ${press}`);
    button.props.onClick();
  }
  return { said: words(page), buttons: pressable.map(words) };
}

/** Every text in a rendered tree. */
function words(node: any): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(words).join("");
  if (!node || typeof node !== "object" || !("props" in node)) return "";
  return words("rendered" in node ? node.rendered : node.props.children);
}

const ADDONS = /torrentio|sootio|media\s?fusion|\bcomet\b|aio[\s-]?streams|knight\s?crawler/i;

function assertNamesNone(text: string, where = text) {
  assert.doesNotMatch(text, ADDONS, where);
  assert.equal(elfProductFor({ name: text }), null, where);
}

const onBrowseAddons = () => opened.push("addons");
const ladder = (more: object = {}): Reads => ({
  file: "play-picker/picker-empty-ladder.tsx",
  name: "PickerEmptyLadder",
  props: {
    meta,
    result: null,
    addonsSettled: true,
    pipelineDone: true,
    streamIds: ["tt1"],
    debridCount: 1,
    addonCount: 1,
    noStreamAddon: false,
    unreadAddons: false,
    allCount: 0,
    rawCount: 0,
    onBrowseAddons,
    ...more,
  },
});
const outcome = (more: object = {}) => ({
  tried: 0,
  found: 0,
  rawCount: 0,
  down: [],
  unread: false,
  addonCount: 1,
  debridCount: 1,
  noStreamAddon: false,
  ...more,
});
const popup = (more: object = {}, props: object = {}): Reads => ({
  file: "play-picker/auto-exhausted-modal.tsx",
  name: "AutoExhaustedModal",
  props: { meta, outcome: outcome(more), onBrowseAddons, ...props },
});
const bpPopup = (more: object = {}): Reads => ({
  file: "big-picture/bp-stream-dialogs.tsx",
  name: "BpAutoExhaustedDialog",
  props: { title: "Dune", outcome: outcome(more) },
});
/** The popup of the desktop and the dialog of Big Picture. */
const popups = (more: object = {}) => [popup(more), bpPopup(more)];
const noSources: Reads = {
  file: "play-picker/no-sources-modal.tsx",
  name: "NoSourcesConfiguredModal",
  props: { meta },
};
const bpNoSources: Reads = {
  file: "big-picture/bp-stream-dialogs.tsx",
  name: "BpNoSourcesDialog",
  props: { title: "Dune" },
};
const ofFilm = (id: string) => ladder({ meta: { ...meta, id } });

const tips = [read(ofFilm("kitsu:1")), read(ladder()), read(ladder(), undefined, false)];
const states = [
  {},
  { debridCount: 0 },
  { noStreamAddon: true },
  { addonCount: 0 },
  { unread: true },
  { down: ["One"] },
  { rawCount: 2 },
  { rawCount: 2, found: 2 },
  { rawCount: 2, found: 2, tried: 2 },
];
const screens = [
  ...tips,
  ...[
    ladder({ debridCount: 0 }),
    ladder({ noStreamAddon: true }),
    ladder({ addonCount: 0 }),
    ladder({ unreadAddons: true }),
    noSources,
    { ...noSources, props: { meta: { ...meta, name: undefined } } },
    bpNoSources,
    { file: "addons/installed-pane.tsx", name: "InstalledPane", props: { installed: [] } },
    ...states.flatMap(popups),
  ].map((screen) => read(screen)),
];

test("help for a missing source names no stream addon", () => {
  assert.equal(new Set(tips.map((tip) => tip.said)).size, 3, "each tip is on screen once");
  for (const { said } of screens) {
    assert.ok(said.length > 20, `the screen says only "${said}"`);
    assertNamesNone(said);
  }
});

test("the names of stream addons are noticed, also in other languages", () => {
  for (const name of ["StremThru, Jackettio", "Torrentio", "KnightCrawler", "Nuvio Streams"])
    assert.throws(() => assertNamesNone(`Installiere ein Stream-Add-on (${name}).`), name);
});

test("without a stream addon the picker says so and leads to the addons, with or without debrid", () => {
  for (const debridCount of [0, 1]) {
    opened = [];
    const { said } = read(ladder({ debridCount, noStreamAddon: true, addonCount: 0 }), BROWSE);
    assert.ok(said.includes(NONE), said);
    assert.doesNotMatch(said, /Harbor queried|another stream addon|Set up a debrid|in use/);
    assert.deepEqual(opened, ["addons"]);
  }
});

test("a picker that could ask no addon does not say that it asked", () => {
  for (const debridCount of [0, 1]) {
    opened = [];
    const { said } = read(ladder({ debridCount, addonCount: 0 }), BROWSE);
    assert.ok(said.includes(UNASKED), said);
    assert.doesNotMatch(said, /Harbor queried|is installed|Set up a debrid/);
    assert.deepEqual(opened, ["addons"]);
  }
});

test("a picker that could not read or reach an addon does not say what is missing", () => {
  const down = { addonErrors: [{ id: "one", name: "One", code: "timeout" }] };
  for (const debridCount of [0, 1]) {
    const unread = read(ladder({ debridCount, addonCount: 0, unreadAddons: true })).said;
    assert.match(unread, /^Could not load sources.*cannot tell whether/);
    const silent = read(ladder({ debridCount, result: down })).said;
    assert.match(silent, /^\{name\} could not be reached.*cannot tell whether/);
    for (const said of [unread, silent])
      assert.doesNotMatch(said, /Harbor queried|is installed|in use|debrid/);
  }
});

test("a picker whose filters hid every source says only that, also when an addon was down", () => {
  const result = { rejected: [], addonErrors: [{ id: "one", name: "One", code: "timeout" }] };
  for (const debridCount of [0, 1])
    for (const more of [{}, { unreadAddons: true }, { result }]) {
      const { said } = read(ladder({ ...more, debridCount, rawCount: 3 }));
      assert.match(said, /Strict filters dropped everything/);
      assert.doesNotMatch(said, /cannot tell whether|debrid/);
    }
});

test("a film that is still in cinemas is called that, with or without debrid", () => {
  const rejected = Array.from({ length: 3 }, () => ({ reason: "scam-score-9" }));
  const inCinemas = { meta: { ...meta, inTheaters: true }, result: { rejected }, rawCount: 3 };
  for (const debridCount of [0, 1]) {
    const { said } = read(ladder({ ...inCinemas, debridCount }));
    assert.match(said, /^Not out yet/);
    assert.doesNotMatch(said, /Strict filters|Set up a debrid/);
  }
});

test("with a stream addon nothing says that none is installed and more can be found", () => {
  opened = [];
  const { said } = read(ladder(), BROWSE);
  assert.ok(!said.includes(NONE), said);
  assert.deepEqual(opened, ["addons"]);
});

test("the picker does not call an addon missing while sources were hidden", () => {
  for (const debridCount of [0, 1])
    for (const missing of [{ noStreamAddon: true }, { addonCount: 0 }]) {
      const { said } = read(ladder({ ...missing, debridCount, rawCount: 3 }));
      assert.ok(said.length > 20 && !said.includes(NONE) && !said.includes(UNASKED), said);
    }
});

test("the desktop and Big Picture say the same of a search and lead to the addons when more of them may help", () => {
  const nothing = { noStreamAddon: true, addonCount: 0 };
  const some = { rawCount: 3, found: 3 };
  for (const [state, headline, part, leads, reasons] of [
    [{}, "No sources found", "No addon has a source for {title}.", true, 2],
    [{ debridCount: 0 }, "No sources found", "No addon has a source for {title}.", true, 3],
    [nothing, "No sources found", NONE, true, 0],
    [{ addonCount: 0 }, "No sources found", UNASKED, true, 0],
    [{ unread: true, addonCount: 0 }, "Could not load sources", "cannot tell whether", false, 0],
    [{ down: ["One"] }, "{name} could not be reached", "cannot tell whether", false, 0],
    [{ down: ["One", "Two"] }, "{n} sources couldn't be reached", "cannot tell", false, 0],
    [{ rawCount: 3 }, "Strict filters dropped everything", "too tight", false, 0],
    [{ rawCount: 3, down: ["One"] }, "Strict filters dropped everything", "too tight", false, 0],
    [{ ...some, ...nothing }, "No source starts by itself", "pick one yourself", false, 0],
    [{ ...some, tried: 3 }, "No source played", "none of them played", false, 2],
  ] as const) {
    const given = exhausted.exhaustedWords(t, { title: "Dune", ...outcome(state) });
    assert.equal(given.reasons.length, reasons, headline);
    for (const view of popups(state)) {
      const { said, buttons } = read(view);
      for (const text of [headline, part, ...given.reasons]) assert.ok(said.includes(text), said);
      assert.equal(said.includes(LIKELY), reasons > 0, said);
      assert.equal(buttons[0] === BROWSE, leads, `${headline}: ${buttons}`);
      assert.equal(buttons.includes(BROWSE), leads, `${headline}: ${buttons}`);
      assert.ok(buttons.some((b) => /Browse streams manually|Browse sources/.test(b)));
    }
  }
});

test("sources that were found and tried are not called too new to exist", () => {
  for (const view of popups({ rawCount: 2, found: 2, tried: 2 }))
    assert.doesNotMatch(read(view).said, /no source has it yet/);
});

test("whoever has a debrid service is not told that a key is missing", () => {
  for (const state of [{}, { rawCount: 2, found: 2, tried: 2 }])
    for (const debridCount of [0, 1])
      for (const view of popups({ ...state, debridCount }))
        assert.equal(/debrid key .* missing/.test(read(view).said), debridCount === 0);
  for (const view of popups({ rawCount: 2, found: 2, tried: 2 }))
    assert.match(read(view).said, /Your debrid subscription has expired/);
});

test("both Big Picture dialogs start on the way to the addons, or on their own way on", () => {
  for (const view of [bpPopup({ noStreamAddon: true }), bpNoSources])
    assert.equal(read(view).buttons[0], BROWSE);
  as({ kid: {} }, () => {
    assert.equal(read(bpPopup({ noStreamAddon: true })).buttons[0], "Browse sources");
    assert.equal(read(bpNoSources).buttons[0], "Back");
  });
});

test("the ways to the addons open them, also out of Big Picture", () => {
  for (const [view, way] of [
    [popup({ noStreamAddon: true }), ["addons"]],
    [noSources, ["addons"]],
    [bpPopup({ noStreamAddon: true }), ["out of Big Picture", "addons"]],
    [bpNoSources, ["out of Big Picture", "addons"]],
  ] as const) {
    opened = [];
    read(view, BROWSE);
    assert.deepEqual(opened, way, view.name);
  }
});

test("nothing leads to the addons where they cannot be opened", () => {
  const dialogs = [bpPopup(), bpNoSources];
  const leads = (views: Reads[]) => views.some((view) => read(view).buttons.includes(BROWSE));
  assert.equal(leads(dialogs), true);
  as({ tv: true }, () => assert.equal(leads(dialogs), false));
  as({ kid: {} }, () => assert.equal(leads([...dialogs, noSources]), false));
  as({ locked: true }, () => assert.equal(leads([...dialogs, noSources]), false));
  as({ locked: true, hidden: false }, () => assert.equal(leads([noSources]), true));
  const { said, buttons } = read(popup({ noStreamAddon: true }, { onBrowseAddons: null }));
  assert.ok(said.includes(NONE));
  assert.equal(buttons[0], "Browse streams manually");
  for (const more of [{}, { noStreamAddon: true }, { addonCount: 0 }])
    assert.deepEqual(read(ladder({ ...more, onBrowseAddons: null })).buttons, []);
});

test("the window without any source says each thing once", () => {
  assert.equal(read(noSources).said.match(/install a stream addon/gi)?.length, 1);
});

test("the popup asks for a translation of every text, with an episode as well", () => {
  const { said } = read(popup({}, { episode: { season: 1, episode: 2 } }));
  let rest = said.replace("Harbor", "");
  for (const key of [...keys].sort((a, b) => b.length - a.length)) rest = rest.replace(key, "");
  assert.equal(rest, "");
});

test("the sample row in the badge settings names no stream addon", () => {
  const mark = (key: string) => {
    if (/addon/i.test(key)) keys.add(key);
    return `${key.at(-1)}‹${key}›`;
  };
  const { said } = read({
    file: "settings/stream-badges-panel/stream-row-preview.tsx",
    name: "StreamRowPreview",
    props: {},
    known: {
      "@/lib/i18n": { useT: () => mark },
      "@/lib/settings": { useSettings: () => ({ settings: { showQualityBadge: false } }) },
      "@/lib/stream-badges": { useMatchedRules: () => [] },
    },
  });
  assert.match(said, /‹[^›]*4K[^›]*›/, "translators see the whole line");
  assert.match(said, /KK‹[^›]*4K›/, "the logo is the first letter of that line");
  assertNamesNone(said);
});

test("the help is translated in every language and names no stream addon there either", async () => {
  assert.ok(keys.size > 10, `only ${keys.size} texts were asked for`);
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: catalog } = await import(`../src/lib/i18n/locales/${code}.ts`);
    for (const key of keys) {
      // A single word can be the same in both languages, a sentence is not.
      const same = catalog[key] === key && key.endsWith(".");
      assert.ok(catalog[key] && !same, `${code} has no words for ${key}`);
      assertNamesNone(catalog[key], code);
    }
  }
});
