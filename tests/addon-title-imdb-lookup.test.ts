// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import type { Addon } from "../src/lib/addons.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import { pickImdbByTitle, titleLookupNeeded } from "../src/lib/streams/title-imdb-lookup.ts";

const RINGS = "The Lord of the Rings: The Rings of Power";

const addon = (id: string, manifest: Record<string, unknown>, transportUrl?: string) =>
  ({
    manifest: { id, name: id, version: "1.0.0", ...manifest },
    transportUrl: transportUrl ?? `https://${id}.example/manifest.json`,
  }) as unknown as Addon;

const imdbStreams = addon("imdb-streams", {
  resources: ["stream"],
  types: ["movie", "series"],
  idPrefixes: ["tt"],
});
const catalogOnly = addon("mx-catalog", {
  resources: ["catalog", "meta"],
  types: ["series"],
  idPrefixes: ["mx:"],
});
const ownStreams = addon("mx-streams", {
  resources: [{ name: "stream", types: ["series"], idPrefixes: ["mx:"] }],
  types: ["series"],
});

const title = (over: Partial<Meta> = {}): Meta => ({
  id: "mx:507:the-rings-of-power",
  type: "series",
  name: RINGS,
  releaseInfo: "2022",
  addonOrigin: { id: "mx-catalog", name: "MX" },
  ...over,
});

test("a title is looked up by name when no installed addon streams its own id", () => {
  assert.equal(titleLookupNeeded(title(), [imdbStreams, catalogOnly]), true);
  assert.equal(titleLookupNeeded(title({ type: "movie" }), [imdbStreams, catalogOnly]), true);
});

test("nothing is looked up when no addon is there to use the answer", () => {
  assert.equal(titleLookupNeeded(title(), []), false);
});

test("a title whose own id an addon streams keeps that id", () => {
  assert.equal(titleLookupNeeded(title(), [imdbStreams, ownStreams]), false);
});

test("an addon that declares no id prefixes only counts when it listed the title", () => {
  const anyId = addon("any-id", { resources: ["stream"], types: ["series"] });
  assert.equal(titleLookupNeeded(title(), [anyId]), true);
  const origin = { id: "any-id", name: "Any" };
  assert.equal(titleLookupNeeded(title({ addonOrigin: origin }), [anyId]), false);
});

test("a stream entry without prefixes goes by the ones of its addon", () => {
  const inherits = addon("inherits", {
    resources: [{ name: "stream", types: ["series"] }],
    types: ["series"],
    idPrefixes: ["mx:"],
  });
  assert.equal(titleLookupNeeded(title(), [inherits]), false);
});

test("prefixes that name no id are no claim to a title", () => {
  const empty = addon("empty", { resources: ["stream"], types: ["series"], idPrefixes: [""] });
  const broken = addon("broken", { resources: ["stream"], types: ["series"], idPrefixes: 507 });
  assert.equal(titleLookupNeeded(title(), [empty, broken]), true);
});

test("a single prefix written as text counts like a list with one", () => {
  const text = addon("text", { resources: ["stream"], types: ["series"], idPrefixes: "mx:" });
  assert.equal(titleLookupNeeded(title(), [text]), false);
  assert.equal(titleLookupNeeded(title({ id: "other:1" }), [text]), true);
});

test("addons that are never asked for streams do not hold a title back", () => {
  const manifest = { resources: ["stream"], types: ["series"], idPrefixes: ["mx:"] };
  const unasked = [
    addon("app.torbox.stremio", manifest),
    addon("aiostatus", manifest),
    addon("org.stremio.local", manifest),
  ];
  for (const one of unasked) {
    assert.equal(titleLookupNeeded(title(), [one]), true, one.manifest.id);
  }
});

test("the addon that listed a title is trusted to stream it whatever its prefixes say", () => {
  const origin = { id: "imdb-streams", name: "Streams" };
  assert.equal(titleLookupNeeded(title({ addonOrigin: origin }), [imdbStreams]), false);
});

test("anime ids with their own IMDb mapping are not looked up by name", () => {
  assert.equal(titleLookupNeeded(title({ id: "anilist:1" }), [imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ id: "anidb:1" }), [imdbStreams]), false);
});

test("only movies and series are looked up by name", () => {
  assert.equal(titleLookupNeeded(title({ type: "other" }), [imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ type: "anime" }), [imdbStreams]), false);
});

test("live channels and ids Harbor already understands are never looked up by name", () => {
  assert.equal(titleLookupNeeded(title({ type: "tv" }), [imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ type: "channel" }), [imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ id: "tt7631058" }), [imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ id: "kitsu:1" }), [imdbStreams]), false);
});

test("a title listed by a plugin stays with that plugin", () => {
  const origin = { id: "plugin-a", name: "Plugin", base: "harbor-plugin://plugin-a" };
  assert.equal(titleLookupNeeded(title({ addonOrigin: origin }), [imdbStreams]), false);
  const saved = title({
    id: "capstan:vega:abc",
    addonOrigin: { id: "plugin-a", name: "Plugin" },
  });
  assert.equal(titleLookupNeeded(saved, [imdbStreams]), false, "a saved row may keep only its id");
});

test("a title that carries its own streams is not looked up", () => {
  const videos = [{ id: "v1", season: 1, episode: 1, streams: [{ url: "https://a.test/1.mp4" }] }];
  assert.equal(titleLookupNeeded(title({ videos }), [imdbStreams]), false);
});

test("the year separates two titles with the same name", () => {
  const dune = [
    { id: "tt1160419", name: "Dune", releaseInfo: "2021" },
    { id: "tt0087182", name: "Dune", releaseInfo: "1984" },
  ];
  assert.equal(pickImdbByTitle(dune, "Dune", "1984"), "tt0087182");
  assert.equal(pickImdbByTitle(dune, " dune ", "2021"), "tt1160419");
  assert.equal(pickImdbByTitle(dune, "Dune", "2000"), null);
});

test("an exact year wins over a neighbouring one", () => {
  const metas = [
    { id: "tt1", name: "Twin", releaseInfo: "2011" },
    { id: "tt2", name: "Twin", releaseInfo: "2010" },
  ];
  assert.equal(pickImdbByTitle(metas, "Twin", "2010"), "tt2");
  assert.equal(pickImdbByTitle(metas.slice(0, 1), "Twin", "2010-2014"), "tt1");
});

test("two titles that share both name and year are not guessed between", () => {
  const office = [
    { id: "tt10193026", name: "The Office", releaseInfo: "2024" },
    { id: "tt39009090", name: "The Office", releaseInfo: "2024" },
    { id: "tt34231110", name: "The Office", releaseInfo: "2026" },
    { id: "tt39019283", name: "The Office", releaseInfo: "2026" },
  ];
  assert.equal(pickImdbByTitle(office, "The Office", "2024"), null);
  assert.equal(pickImdbByTitle(office.slice(1, 3), "The Office", "2025"), null);
  const listedTwice = [office[0], office[0]];
  assert.equal(pickImdbByTitle(listedTwice, "The Office", "2024"), "tt10193026");
});

test("a title listed twice with different years matches on either of them", () => {
  const twice = [
    { id: "tt1", name: "Twin", releaseInfo: "2010" },
    { id: "tt1", name: "Twin", releaseInfo: "2015" },
  ];
  assert.equal(pickImdbByTitle(twice, "Twin", "2010"), "tt1");
  assert.equal(pickImdbByTitle(twice, "Twin", "2015"), "tt1");
  assert.equal(pickImdbByTitle(twice, "Twin", "2012"), null);
});

test("a year is found wherever the release text carries it", () => {
  const dune = [{ id: "tt0142032", name: "Dune", releaseInfo: "2000" }];
  for (const text of ["Sep 2025", "(2025)", "2025-09-01", "2025–"]) {
    assert.equal(pickImdbByTitle(dune, "Dune", text), null, text);
  }
  assert.equal(pickImdbByTitle(dune, "Dune", "Dec 2000"), "tt0142032");
  assert.equal(pickImdbByTitle(dune, "Dune", 2000 as never), "tt0142032");
});

test("a number that is no year does not count as one", () => {
  const dune = [{ id: "tt1160419", name: "Dune", releaseInfo: "2021" }];
  for (const text of ["1080", "2160", "1440 2021"]) {
    assert.equal(pickImdbByTitle(dune, "Dune", text), "tt1160419", text);
  }
  const classic = [{ id: "tt0000001", name: "Carmencita", releaseInfo: "1894" }];
  assert.equal(pickImdbByTitle(classic, "Carmencita", "1894"), "tt0000001");
  assert.equal(pickImdbByTitle(classic, "Carmencita", "1994"), null);
});

test("without a year only a single exact name match is trusted", () => {
  const rings = [
    { id: "tt7631058", name: RINGS, releaseInfo: "2022" },
    { id: "tt8306578", name: "Lord of the Rings 1x01", releaseInfo: "2014" },
  ];
  assert.equal(pickImdbByTitle(rings, RINGS, undefined), "tt7631058");
  const twice = [...rings, { id: "tt9", name: RINGS, releaseInfo: "1999" }];
  assert.equal(pickImdbByTitle(twice, RINGS, undefined), null);
});

test("entries without an IMDb id or a name are ignored", () => {
  const metas = [
    { id: "mx:1", name: RINGS, releaseInfo: "2022" },
    { id: "ttrings", name: RINGS, releaseInfo: "2022" },
    { id: "tt5" },
    { id: "tt6", name: 6 },
    { id: 7, name: RINGS, releaseInfo: "2022" },
    null,
  ];
  assert.equal(pickImdbByTitle(metas as never, RINGS, "2022"), null);
});
