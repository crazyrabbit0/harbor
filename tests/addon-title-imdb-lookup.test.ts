// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import type { Addon } from "../src/lib/addons.ts";
import { persistableAddonOrigin, type AddonOrigin, type Meta } from "../src/lib/cinemeta.ts";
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

test("a stream entry with an empty list of prefixes goes by the ones of its addon", () => {
  const entry = { name: "stream", types: ["series"], idPrefixes: [] };
  const own = addon("own", { resources: [entry], types: ["series"], idPrefixes: ["mx:"] });
  assert.equal(titleLookupNeeded(title(), [own]), false);
  const other = addon("other", { resources: [entry], types: ["series"], idPrefixes: ["tt"] });
  assert.equal(titleLookupNeeded(title(), [other]), true);
});

test("an addon that streams the title's ids only for the other kind does not hold it back", () => {
  const film = title({ type: "movie" });
  assert.equal(titleLookupNeeded(film, [imdbStreams, ownStreams]), true);
  assert.equal(titleLookupNeeded(title(), [imdbStreams, ownStreams]), false);
  const named = addon("named", { resources: ["stream"], types: ["series"], idPrefixes: ["mx:"] });
  assert.equal(titleLookupNeeded(film, [named]), true);
  const origin = { id: "mx-streams", name: "MX" };
  assert.equal(
    titleLookupNeeded(title({ type: "movie", addonOrigin: origin }), [ownStreams]),
    true,
  );
  const films = addon("films", { resources: ["stream"], types: ["movie"], idPrefixes: ["mx:"] });
  assert.equal(titleLookupNeeded(title(), [films]), true);
  assert.equal(titleLookupNeeded(film, [films]), false);
});

test("an addon with a type of its own still counts, since a saved title loses that type", () => {
  for (const types of [["sport"], ["series", "sport"]]) {
    const own = addon("own", { resources: [{ name: "stream", types, idPrefixes: ["mx:"] }] });
    assert.equal(titleLookupNeeded(title({ type: "movie" }), [own]), false, String(types));
  }
});

test("a stream entry without types is never asked, so it only counts for the addon's own title", () => {
  for (const types of [undefined, []]) {
    const entry = { name: "stream", types, idPrefixes: ["mx:"] };
    const own = addon("own", { resources: [entry], types: ["series"] });
    assert.equal(titleLookupNeeded(title(), [own]), true, String(types));
    const origin = { id: "own", name: "Own" };
    assert.equal(titleLookupNeeded(title({ addonOrigin: origin }), [own]), false, String(types));
  }
});

test("an id that only starts like an IMDb one is no claim of an addon for IMDb ids", () => {
  assert.equal(titleLookupNeeded(title({ id: "ttv:12345" }), [imdbStreams]), true);
  const own = addon("ttv", { resources: ["stream"], types: ["series"], idPrefixes: ["ttv:"] });
  assert.equal(titleLookupNeeded(title({ id: "ttv:12345" }), [imdbStreams, own]), false);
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

test("the addon that listed a title is known by its address when the origin names a catalog", () => {
  const listed = (origin: Partial<AddonOrigin>, addons = [imdbStreams]) =>
    titleLookupNeeded(
      title({ addonOrigin: { id: "imdb-streams-series-top", name: "Streams", ...origin } }),
      addons,
    );
  assert.equal(listed({ base: "https://imdb-streams.example" }), false);
  assert.equal(listed({ base: "https://other.example" }), true, "another addon listed it");
  const saved = (base: string) => persistableAddonOrigin({ id: "imdb-streams-series-top", base })!;
  assert.equal(listed(saved("https://imdb-streams.example")), false);
  assert.equal(listed(saved("https://imdb-streams.example"), [catalogOnly]), true);
  assert.equal(listed(saved("https://imdb-streams.example/key")), true, "a key is never saved");
});

test("an addon with a broken address does not stop the others from being compared", () => {
  const broken = addon("broken", { resources: ["stream"], types: ["series"] }, "no address");
  const origin = { id: "catalog", name: "MX", base: "https://imdb-streams.example" };
  assert.equal(titleLookupNeeded(title({ addonOrigin: origin }), [broken, imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ addonOrigin: origin }), [broken]), true);
  const saved = persistableAddonOrigin(origin);
  assert.equal(titleLookupNeeded(title({ addonOrigin: saved }), [broken, imdbStreams]), false);
  const lost = { ...origin, base: "no address" };
  assert.equal(titleLookupNeeded(title({ addonOrigin: lost }), [imdbStreams]), true);
});

test("anime ids with their own IMDb mapping are not looked up by name", () => {
  assert.equal(titleLookupNeeded(title({ id: "anilist:1" }), [imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ id: "anidb:1" }), [imdbStreams]), false);
  assert.equal(titleLookupNeeded(title({ id: "mal:1" }), [imdbStreams]), false);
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

test("what already has an IMDb id to ask for is not looked up", () => {
  const needed = (over: Partial<Meta>, videoId?: string) =>
    titleLookupNeeded(
      title(over),
      [imdbStreams],
      videoId ? { season: 1, episode: 2, videoId } : undefined,
    );
  assert.equal(needed({}, "tt1586680:1:2"), false);
  assert.equal(needed({}, "mx:507:1:2"), true);
  assert.equal(needed({}, "ttv:507:1:2"), true, "that is no IMDb id");
  const plays = (defaultVideoId: string) => ({ behaviorHints: { defaultVideoId } });
  assert.equal(needed({ type: "movie", ...plays("tt1160419") }), false);
  assert.equal(needed({ type: "movie", ...plays("mx:film") }), true);
  assert.equal(needed(plays("tt1586680:1:1"), "mx:507:1:2"), true, "another episode has it");
  const unnamed = { season: 1, episode: 2 };
  assert.equal(titleLookupNeeded(title(plays("tt1586680:1:1")), [imdbStreams], unnamed), true);
});

test("a title whose addon names its IMDb id is not looked up", () => {
  assert.equal(titleLookupNeeded(title({ imdb_id: "tt1586680" }), [imdbStreams]), false);
  for (const imdb_id of ["", "mx:507", "tt", "tt1586680:1:2", ["tt1586680"], 1586680]) {
    const named = title({ imdb_id: imdb_id as string });
    assert.equal(titleLookupNeeded(named, [imdbStreams]), true, JSON.stringify(imdb_id));
  }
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

test("only the episode that carries streams of its own is not looked up", () => {
  const streams = [{ url: "https://a.test/1.mp4" }];
  const videos = [
    { id: "v1", season: 1, episode: 1, streams },
    { id: "v2", season: 1, episode: 2 },
    { id: "v3", season: 1, number: 3, streams: [] },
    { id: "v4", season: 1, number: 4, streams },
    { id: "extra", season: 1, episode: 2, streams },
  ];
  const needed = (episode: { season: number; episode: number; videoId?: string }) =>
    titleLookupNeeded(title({ videos }), [imdbStreams], episode);
  assert.equal(needed({ season: 1, episode: 1 }), false);
  assert.equal(needed({ season: 1, episode: 2 }), true);
  assert.equal(needed({ season: 1, episode: 3 }), true, "an empty list is no stream");
  assert.equal(needed({ season: 1, episode: 4 }), false);
  assert.equal(needed({ season: 1, episode: 5 }), true, "the addon does not list it");
  assert.equal(needed({ season: 2, episode: 1 }), true, "another season");
  assert.equal(needed({ season: 1, episode: 2, videoId: "extra" }), false);
});

test("a film with several files goes by the one that is the film itself", () => {
  const streams = [{ url: "https://a.test/1.mp4" }];
  const film = title({ type: "movie" });
  const needed = (videos: Meta["videos"]) => titleLookupNeeded({ ...film, videos }, [imdbStreams]);
  const extra = { id: "extra", streams };
  assert.equal(needed([extra, { id: film.id, streams }]), false);
  assert.equal(needed([extra, { id: film.id }]), true);
  assert.equal(needed([extra, { id: "bonus" }]), true, "none of them is known to be the film");
  assert.equal(needed([extra]), false, "a single file is the film");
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
  for (const text of ["1080", "2160", "1440 2021", "12000", "20001"]) {
    assert.equal(pickImdbByTitle(dune, "Dune", text), "tt1160419", text);
  }
  const classic = [{ id: "tt0000001", name: "Carmencita", releaseInfo: "1894" }];
  assert.equal(pickImdbByTitle(classic, "Carmencita", "1894"), "tt0000001");
  assert.equal(pickImdbByTitle(classic, "Carmencita", "1994"), null);
});

test("a name matches however its accents are written", () => {
  const amelie = [{ id: "tt0211915", name: "Am\u00e9lie", releaseInfo: "2001" }];
  assert.equal(pickImdbByTitle(amelie, "Ame\u0301lie", "2001"), "tt0211915");
  const split = [{ ...amelie[0], name: "Ame\u0301lie" }];
  assert.equal(pickImdbByTitle(split, "Am\u00e9lie", "2001"), "tt0211915");
});

test("a name matches in the other spellings that catalogs use", () => {
  for (const [listed, name] of [
    ["Am\u00e9lie", "Amelie"],
    ["WALL\u00b7E", "WALL-E"],
    ["Pok\u00e9mon", "Pokemon"],
    ["Fast & Furious", "Fast and Furious"],
    ["Mission: Impossible", "Mission Impossible"],
    ["Grey's Anatomy", "Greys Anatomy"],
    ["Grey\u2019s Anatomy", "Grey's Anatomy"],
    ["Kill Bill: Vol. 1", "Kill Bill Vol 1"],
    ["The Matrix", "The Matrix (1999)"],
  ]) {
    const metas = [{ id: "tt1", name: listed, releaseInfo: "1999" }];
    assert.equal(pickImdbByTitle(metas, name, "1999"), "tt1", name);
    assert.equal(pickImdbByTitle(metas, name, "2010"), null, `${name} of another year`);
  }
});

test("names that differ in more than their spelling stay apart", () => {
  for (const [listed, name] of [
    ["Kill Bill: Vol. 1", "Kill Bill: Vol. 2"],
    ["Alien", "Aliens"],
    ["\u304b\u304d", "\u304c\u304e"],
    ["\u0939\u093f\u0928\u093e", "\u0939\u0940\u0928\u093e"],
    ["???", "!!!"],
  ]) {
    const metas = [{ id: "tt1", name: listed, releaseInfo: "1999" }];
    assert.equal(pickImdbByTitle(metas, name, "1999"), null, name);
    assert.equal(pickImdbByTitle(metas, listed, "1999"), "tt1", listed);
  }
});

test("a sign in the name decides between two titles that are otherwise the same", () => {
  const both = [
    { id: "tt1", name: "Am\u00e9lie", releaseInfo: "2001" },
    { id: "tt2", name: "Amelie", releaseInfo: "2001" },
  ];
  for (const year of ["2001", "2002", undefined]) {
    assert.equal(pickImdbByTitle(both, "Am\u00e9lie", year), "tt1", year);
    assert.equal(pickImdbByTitle(both, "Ame\u0301lie", year), "tt1", year);
    assert.equal(pickImdbByTitle(both, "Am\u00e9lie (2001)", year), "tt1", year);
    assert.equal(pickImdbByTitle(both, "AM\u00c8LIE", year), null, "neither is spelled like that");
    assert.equal(pickImdbByTitle(both, "Amelie", year), null, "its accent may just be missing");
  }
  const mothers = [
    { id: "tt1", name: "Mother", releaseInfo: "2009" },
    { id: "tt2", name: "Mother!", releaseInfo: "2017" },
  ];
  assert.equal(pickImdbByTitle(mothers, "mother!", undefined), "tt2");
  assert.equal(pickImdbByTitle(mothers, "Mother", undefined), null);
  assert.equal(pickImdbByTitle(mothers, "Mother", "2009"), "tt1");
});

test("a name with and may stand for the title with an ampersand, but not the other way round", () => {
  const both = [
    { id: "tt1", name: "Fast & Furious", releaseInfo: "2009" },
    { id: "tt2", name: "Fast and Furious", releaseInfo: "1939" },
  ];
  assert.equal(pickImdbByTitle(both, "Fast and Furious", undefined), null);
  assert.equal(pickImdbByTitle(both, "Fast & Furious", undefined), "tt1");
  assert.equal(pickImdbByTitle(both, "Fast and Furious", "2009"), "tt1");
});

test("a space may stand for a sign that a title has in its place", () => {
  const both = [
    { id: "tt1", name: "Spider-Man", releaseInfo: "2002" },
    { id: "tt2", name: "Spider Man", releaseInfo: "1969" },
  ];
  assert.equal(pickImdbByTitle(both, "Spider Man", undefined), null);
  assert.equal(pickImdbByTitle(both, "Spider-Man", undefined), "tt1");
});

test("a name without the accent of one title is not taken for the other one", () => {
  const shoguns = [
    { id: "tt2788316", name: "Sh\u014dgun", releaseInfo: "2024-" },
    { id: "tt0080274", name: "Shogun", releaseInfo: "1980" },
  ];
  assert.equal(pickImdbByTitle(shoguns, "Shogun", undefined), null);
  assert.equal(pickImdbByTitle(shoguns, "Shogun", "2024"), "tt2788316");
  assert.equal(pickImdbByTitle(shoguns, "Shogun", "1980"), "tt0080274");
  const parts = shoguns.map((entry) => ({ ...entry, name: `${entry.name}: Part 1` }));
  assert.equal(pickImdbByTitle(parts, "Shogun: Part 1", undefined), null);
});

test("a year in the name counts when the title has no other", () => {
  const dune = [{ id: "tt1160419", name: "Dune", releaseInfo: "2021" }];
  assert.equal(pickImdbByTitle(dune, "Dune (1984)", undefined), null);
  assert.equal(pickImdbByTitle(dune, "Dune (2021)", undefined), "tt1160419");
  assert.equal(pickImdbByTitle(dune, "Dune (1984)", "2021"), "tt1160419");
  const future = [{ id: "tt1856101", name: "Blade Runner 2049", releaseInfo: "2017" }];
  assert.equal(pickImdbByTitle(future, "Blade Runner 2049", undefined), "tt1856101");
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
    { id: "tt7631058:1:1", name: RINGS, releaseInfo: "2022" },
    { id: "tt5" },
    { id: "tt6", name: 6 },
    { id: 7, name: RINGS, releaseInfo: "2022" },
    null,
  ];
  assert.equal(pickImdbByTitle(metas as never, RINGS, "2022"), null);
});

test("nothing is looked up while Cinemeta is turned off", () => {
  try {
    localStorage.setItem("harbor.settings", JSON.stringify({ cinemetaEnabled: false }));
    assert.equal(titleLookupNeeded(title(), [imdbStreams]), false);
  } finally {
    localStorage.removeItem("harbor.settings");
  }
  assert.equal(titleLookupNeeded(title(), [imdbStreams]), true);
});
