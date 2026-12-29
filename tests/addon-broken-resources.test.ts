// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readdirSync, readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import type { Addon } from "../src/lib/addons.ts";

const { addonAccepts } = await import("../src/lib/addons.ts");
const { categorizeAddon } = await import("../src/lib/addons-store/store.ts");
const { relatedAddons } = await import("../src/lib/addons-store/recommend.ts");
const { declaresStream } = await import("../src/lib/streams/addon-priority.ts");
const { addonSupportsStream, fetchAddonStreams } = await import("../src/lib/streams/addons.ts");
const { needsImdbId } = await import("../src/lib/streams/title-imdb-lookup.ts");
const { resourceLabels } = await import("../src/views/addons/addons-utils.ts");

const request = { type: "movie", ids: ["tt0480249"] };
const title = {
  id: "mx:507",
  type: "movie" as const,
  name: "Title",
  addonOrigin: { id: "com.example.catalog", name: "Catalog", base: "https://catalog.example" },
};

function addon(resources: unknown): Addon {
  return {
    manifest: {
      id: "com.example.broken",
      name: "Broken",
      resources: resources as Addon["manifest"]["resources"],
      types: ["movie"],
      idPrefixes: ["tt", "mx:"],
    },
    transportUrl: "https://broken.example/manifest.json",
  };
}

async function asked(one: Addon): Promise<string[]> {
  const original = globalThis.fetch;
  const hits: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    hits.push(String(input));
    return new Response('{"streams":[]}', { status: 200 });
  }) as typeof fetch;
  try {
    await fetchAddonStreams([one], request, new AbortController().signal);
  } finally {
    globalThis.fetch = original;
  }
  return hits;
}

const nothing: unknown[] = [[null], [123], [{}], [{ name: 5 }], [["stream"]], null, "stream", {}];
for (const resources of nothing) {
  test(`resources ${JSON.stringify(resources)} offer nothing and break nothing`, async () => {
    const one = addon(resources);
    assert.equal(addonAccepts(one, "stream", "movie", "tt0480249"), false);
    assert.equal(declaresStream(one), false);
    assert.equal(addonSupportsStream(one, request), false);
    assert.equal(needsImdbId(title, [one]), true);
    assert.deepEqual(resourceLabels(one.manifest), []);
    assert.equal(typeof categorizeAddon(one), "string");
    assert.ok(Array.isArray(relatedAddons(one, [one, addon(["stream"])])));
    assert.deepEqual(await asked(one), []);
  });
}

const whole = [
  [null, "stream"],
  [123, { name: "stream", types: ["movie"], idPrefixes: ["tt", "mx:"] }],
];
for (const resources of whole) {
  test(`resources ${JSON.stringify(resources)} still offer streams`, async () => {
    const one = addon(resources);
    assert.equal(addonAccepts(one, "stream", "movie", "tt0480249"), true);
    assert.equal(declaresStream(one), true);
    assert.equal(addonSupportsStream(one, request), true);
    assert.equal(needsImdbId(title, [one]), false);
    assert.deepEqual(resourceLabels(one.manifest), ["stream"]);
    assert.deepEqual(await asked(one), ["https://broken.example/stream/movie/tt0480249.json"]);
  });
}

test("only the helper reads the resources of a manifest", () => {
  const src = new URL("../src/", import.meta.url);
  const readers = (readdirSync(src, { recursive: true }) as string[])
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => /\.tsx?$/.test(name))
    .filter((name) => /\bresources \?\? \[\]/.test(readFileSync(new URL(name, src), "utf8")));
  assert.deepEqual(readers, []);
});
