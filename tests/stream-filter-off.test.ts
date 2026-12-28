import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { parseStream } from "../src/lib/streams/parser.ts";
import { applyTrust } from "../src/lib/streams/trust.ts";
import { partitionByExactAnimeEpisode } from "../src/lib/streams/anime-identity-core.ts";
import { applyStreamPriority } from "../src/lib/streams/priority-partition.ts";
import * as scoring from "../src/lib/streams/scoring.ts";
import type { PipelineInput, PipelineResult } from "../src/lib/streams/pipeline.ts";
import type { Stream } from "../src/lib/streams/types.ts";

const streams: Stream[] = [19, 69, 70].map((ep, index) => ({
  addonId: "fixture-addon",
  addonName: "Fixture addon",
  addonReturnIdx: index,
  title: `Fixture.Anime.S04E${ep}.1080p.WEB-DL.AAC.mkv`,
  url: `https://fixture.invalid/episode-${ep}.mkv`,
  behaviorHints: { videoSize: 1024 ** 3 },
}));

function fixture(native = false, supplied = streams, library: Stream[] = []) {
  const partials: PipelineResult[] = [];
  const coreCalls: any[] = [];
  const mocks: Record<string, any> = {
    "@/lib/debug": { dlog() {} },
    "./addons": {
      fetchAddonStreams: async (
        _: unknown,
        __: unknown,
        ___: unknown,
        progress: (s: Stream[]) => void,
      ) => {
        progress(supplied);
        return supplied;
      },
    },
    "./priority-partition": { applyStreamPriority },
    "./anitomy": { enhanceAnimeStreams: async () => {} },
    "./anime-identity-core": { partitionByExactAnimeEpisode },
    "./library": { fetchLibraryStreams: async () => library },
    "./parser": { parseStream },
    "./trust": { applyTrust },
    "./scoring": scoring,
    "@tauri-apps/api/core": {
      invoke: async (name: string, args: any) => {
        assert.equal(name, "streams_run_pipeline");
        coreCalls.push(args);
        const { keep, rejected } = applyTrust(args.streams, args.trustOpts);
        const corpus = scoring.computeCorpusStats(keep, args.scoreOpts);
        return {
          picker: scoring.rankAndPick(
            keep.map((s) => scoring.scoreStream(s, args.scoreOpts, corpus)),
            [],
            false,
            args.scoreOpts.respectAddonOrder,
          ),
          rejected,
        };
      },
    },
  };
  const code = ts.transpileModule(readFileSync("src/lib/streams/pipeline.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, any> = {};
  new Function("require", "exports", "window", "performance", code)(
    (id: string) => {
      assert.ok(id in mocks, `Unexpected dependency: ${id}`);
      return mocks[id];
    },
    exports,
    native ? { __TAURI_INTERNALS__: {} } : {},
    { now: () => 1000 },
  );
  return {
    coreCalls,
    partials,
    async run(overrides: Partial<PipelineInput> = {}) {
      const result: PipelineResult = await exports.runPipeline(
        {
          request: { type: "series", ids: ["kitsu:123:19"] },
          query: {},
          addons: [],
          debrids: [],
          isAnime: true,
          animeAbsoluteEpisode: 19,
          trust: { disabled: true, isAnime: true, expectedEpisode: 19 },
          score: { activeDebrids: [], respectAddonOrder: true },
          ...overrides,
        },
        new AbortController().signal,
        (partial: PipelineResult) => partials.push(partial),
      );
      for (let i = 0; i < 10; i++) await Promise.resolve();
      return result;
    },
  };
}

for (const native of [false, true]) {
  test(`filters Off retains alternate episode numbers in partial and final ${native ? "native-bound" : "browser"} results`, async () => {
    const h = fixture(native);
    const result = await h.run();
    assert.equal(h.partials.length, 1);
    for (const output of [...h.partials, result]) {
      assert.deepEqual(
        output.picker.all.map((s) => s.url),
        streams.map((s) => s.url),
      );
      assert.deepEqual(output.rejected, []);
    }
    if (native) {
      assert.equal(h.coreCalls.length, 1);
      assert.equal(h.coreCalls[0].streams.length, 3, "all addon results reach the native pipeline");
      assert.equal(h.coreCalls[0].trustOpts.disabled, true);
    }
  });
}

for (const strict of [false, true]) {
  test(`${strict ? "Strict" : "Balanced"} keeps the existing mismatched-episode rejection`, async () => {
    const h = fixture();
    const result = await h.run({ trust: { disabled: false, strict, allowSeasonPacks: true } });
    for (const output of [...h.partials, result]) {
      assert.deepEqual(
        output.picker.all.map((s) => s.episode),
        [19],
      );
      assert.equal(output.rejected.length, 2);
      assert.ok(output.rejected.every((r) => r.reason.startsWith("anime-episode-mismatch:")));
    }
  });
}

test("enabled filtering still accepts an explicitly mapped episode alias", async () => {
  const h = fixture();
  const result = await h.run({ trust: { strict: false }, animeEpisodeAliases: new Set([69]) });
  assert.deepEqual(
    result.picker.all.map((s) => s.episode),
    [19, 69],
  );
  assert.equal(result.rejected.length, 1);
});

test("Off also preserves embedded/preset anime results", async () => {
  const h = fixture();
  const result = await h.run({ presetStreams: streams });
  assert.equal(result.picker.all.length, 3);
  assert.deepEqual(result.rejected, []);
  assert.equal(h.partials.length, 0);
});

test("Off preserves duplicate merging and requested addon ordering", async () => {
  const h = fixture(false, [streams[1], { ...streams[1], addonId: "second-addon" }, streams[0]]);
  const result = await h.run();
  assert.deepEqual(
    result.picker.all.map((s) => s.episode),
    [19, 69],
  );
  assert.deepEqual(
    result.picker.all[1].contributors?.map((c) => c.id),
    ["fixture-addon", "second-addon"],
  );
});

test("non-anime results do not acquire the anime episode restriction", async () => {
  const h = fixture();
  const result = await h.run({ isAnime: false, trust: { strict: false } });
  assert.equal(result.picker.all.length, 3);
  assert.deepEqual(result.rejected, []);
});

for (const native of [false, true]) {
  test(`only streams found through a stand-in IMDb id are judged (${native ? "native" : "browser"})`, async () => {
    const other = (addonId: string, more: Partial<Stream> = {}): Stream => ({
      ...streams[0],
      addonId,
      title: "Another.Show.S01E05.1080p.WEB-DL.mkv",
      url: `https://fixture.invalid/${addonId}.mkv`,
      ...more,
    });
    const right = { title: "Rings.of.Power.S01E03.1080p.WEB-DL.mkv", imdbByTitle: true };
    const supplied = [
      other("own"),
      other("found-wrong", { imdbByTitle: true }),
      other("found-right", right),
    ];
    const h = fixture(native, supplied, [other("rd-library")]);
    const trust = {
      kind: "series" as const,
      strict: true,
      expectedTitle: "Rings of Power",
      expectedSeason: 1,
      expectedEpisode: 3,
    };
    const request = { type: "series", ids: ["mx:1:1:3", "tt1:1:3"], imdbByTitle: true };
    const input = { isAnime: false, request, trust };
    const result = await h.run(input);
    assert.ok(h.partials.length > 0);
    for (const output of [h.partials.at(-1)!, result]) {
      assert.deepEqual(output.picker.all.map((s) => s.addonId).sort(), [
        "found-right",
        "own",
        "rd-library",
      ]);
      assert.deepEqual(
        output.rejected.map((r) => r.stream.addonId),
        ["found-wrong"],
      );
    }
    const off = await fixture(native, supplied).run({ ...input, trust: { disabled: true } });
    assert.equal(off.picker.all.length, 3, "filters off keep everything");
    const usual = await fixture(native, supplied).run({
      ...input,
      request: { ...request, imdbByTitle: false },
    });
    assert.deepEqual(
      usual.picker.all.map((s) => s.addonId),
      ["found-right"],
      "any other title has all its streams judged",
    );
  });

  test(`a stream that the title's own id gives as well is not judged (${native ? "native" : "browser"})`, async () => {
    const wrong = { ...streams[0], title: "Another.Show.S01E05.1080p.WEB-DL.mkv" };
    const found = { ...wrong, imdbByTitle: true };
    const trust = { kind: "series" as const, strict: true, expectedTitle: "Rings of Power" };
    const request = { type: "series", ids: ["mx:1:1:3", "tt1:1:3"], imdbByTitle: true };
    for (const supplied of [
      [wrong, found],
      [found, wrong],
    ]) {
      const h = fixture(native, supplied);
      const result = await h.run({ isAnime: false, request, trust });
      for (const output of [...h.partials, result]) assert.equal(output.picker.all.length, 1);
    }
  });
}
