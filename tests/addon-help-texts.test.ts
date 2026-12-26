// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { type El, treeHarness } from "./helpers/tree-render.ts";

const STREAM_ADDON = /torrentio|mediafusion|\bcomet\b|sootio|aio[\s-]?streams/i;
const meta = { id: "tt1", type: "movie", name: "Dune" };
const viewActions = { goBack() {}, setView() {}, openSettings() {} };

/** Every text in a rendered tree, the message handed to an empty state included. */
function texts(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const { props, ...el } = node as El;
  return "rendered" in el
    ? texts(el.rendered)
    : [...texts(props.message), ...texts(props.children)];
}

/** Renders one component and returns what it says and which keys it asked a translation for. */
function screen(file: string, name: string, props: object, globals: Record<string, any> = {}) {
  const keys = new Set<string>();
  const t = (key: string) => {
    keys.add(key);
    return key;
  };
  const h = treeHarness(
    `src/views/${file}.tsx`,
    {
      "@/lib/i18n": { useT: () => t },
      "@/lib/view": { useViewActions: () => viewActions },
    },
    { lenient: true, globals },
  );
  return { said: texts(h.render({ type: h.exports[name], props })), keys: [...keys] };
}

const nothingFound = (isAnime: boolean, window: object) =>
  screen(
    "play-picker/empty-states",
    "NoSourcesState",
    { addonCount: 1, streamIds: ["tt1"], isAnime },
    { window },
  );
const desktop = { __TAURI_INTERNALS__: {} };
const tips = [nothingFound(true, desktop), nothingFound(false, desktop), nothingFound(false, {})];
const screens = [
  ...tips,
  screen("play-picker/no-sources-modal", "NoSourcesConfiguredModal", { meta }),
  screen("play-picker/auto-exhausted-modal", "AutoExhaustedModal", { meta, triedCount: 0 }),
  screen("play-picker/picker-empty-ladder", "PickerEmptyLadder", {
    meta,
    result: null,
    addonsSettled: true,
    pipelineDone: true,
    streamIds: ["tt1"],
    debridCount: 0,
    addonCount: 1,
    allCount: 0,
    rawCount: 0,
  }),
  screen(
    "addons/installed-pane",
    "InstalledPane",
    { installed: [] },
    { localStorage: { getItem: () => null } },
  ),
];

test("help for a missing source names no stream addon", () => {
  assert.equal(new Set(tips.map(({ said }) => said.join())).size, 3, "each tip is on screen once");
  for (const { said } of screens) {
    assert.ok(said.join().length > 20, `the screen says only "${said.join()}"`);
    assert.deepEqual(
      said.filter((text) => STREAM_ADDON.test(text)),
      [],
    );
  }
});

test("the help is translated in every language and names no stream addon there either", async () => {
  const keys = [...new Set(screens.flatMap((s) => s.keys))];
  assert.ok(keys.length > 5, `only ${keys.length} texts were asked for`);
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: words } = await import(`../src/lib/i18n/locales/${code}.ts`);
    for (const key of keys) {
      assert.ok(words[key] && words[key] !== key, `${code} has no words for ${key}`);
      assert.doesNotMatch(words[key], STREAM_ADDON, code);
    }
  }
});
