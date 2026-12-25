// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test, { before } from "node:test";
import { strToU8, zipSync } from "fflate";
import {
  extractSafeSubtitleEntries,
  loadSubtitleUnzip,
  prepareRankedSubtitleCandidates,
  prepareSubtitleBytes,
  SubtitlePreparationError,
  type PreparedSubtitle,
} from "../src/lib/subtitles/prepare.ts";
import { ARABIC_ASS } from "./fixtures/subtitle-p2-fixtures.ts";
import { prepareSubtitleForSave } from "../src/lib/subtitles/save-to-disk.ts";
import { resolveSwapCues } from "../src/lib/subtitles/autosync/opensubtitles.ts";
import { prepareConsensusCandidate } from "../src/lib/subtitles/autosync/consensus.ts";
import * as encoding from "../src/lib/subtitles/encoding.ts";
import * as language from "../src/lib/subtitles/language.ts";
import * as parser from "../src/lib/subtitles/parser.ts";
import { loadModule } from "./helpers/hook-harness.ts";
import { randomUuid } from "../src/lib/uuid.ts";

const english = `1
00:00:01,000 --> 00:00:02,500
Hello

2
00:00:04,000 --> 00:00:05,500
World
`;

const arabic = `1
00:00:01,000 --> 00:00:02,500
مرحبا

2
00:00:04,000 --> 00:00:05,500
بالعالم
`;

const playable = async (bytes: Uint8Array, format: string) => ({
  url: `memory:${format}:${bytes.length}`,
  cleanup: () => {},
});

function dataUrl(mime: string, bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${mime};base64,${btoa(binary)}`;
}

const manyCues = Array.from(
  { length: 24 },
  (_, index) =>
    `${index + 1}\n00:00:${String(index).padStart(2, "0")},000 --> 00:00:${String(index).padStart(2, "0")},700\nDialogue line ${index + 1}\n`,
).join("\n");

before(loadSubtitleUnzip);

function reasonOf(error: unknown): string | undefined {
  return error instanceof SubtitlePreparationError ? error.reason : undefined;
}

test("prepared subtitles reject parent traversal and absolute archive paths", () => {
  for (const name of [
    "../escape.srt",
    "/absolute.srt",
    "C:\\escape.srt",
    "\\\\server\\share.srt",
  ]) {
    const archive = zipSync({ [name]: strToU8(english) });
    assert.throws(
      () => extractSafeSubtitleEntries(archive),
      (error: unknown) => reasonOf(error) === "unsafe-path",
      name,
    );
  }
});

test("prepared subtitles reject nested archives", () => {
  const nested = zipSync({ "inside.srt": strToU8(english) });
  const byName = zipSync({ "nested.zip": nested });
  assert.throws(
    () => extractSafeSubtitleEntries(byName),
    (error: unknown) => reasonOf(error) === "nested-archive",
  );

  const byMagic = zipSync({ "looks-like.srt": nested });
  assert.throws(
    () => extractSafeSubtitleEntries(byMagic),
    (error: unknown) => reasonOf(error) === "nested-archive",
  );
});

test("prepared subtitles enforce entry, per-file, and total inflated limits", () => {
  const many = Object.fromEntries(
    Array.from({ length: 4 }, (_, index) => [`${index}.txt`, strToU8("x")]),
  );
  assert.throws(
    () => extractSafeSubtitleEntries(zipSync(many), { archiveEntries: 3 }),
    (error: unknown) => reasonOf(error) === "too-many-entries",
  );

  assert.throws(
    () =>
      extractSafeSubtitleEntries(zipSync({ "large.srt": strToU8(english) }), {
        subtitleFileBytes: 8,
      }),
    (error: unknown) => reasonOf(error) === "subtitle-limit",
  );

  assert.throws(
    () =>
      extractSafeSubtitleEntries(
        zipSync({ "a.txt": strToU8("12345"), "b.txt": strToU8("67890") }),
        {
          archiveInflatedBytes: 8,
        },
      ),
    (error: unknown) => reasonOf(error) === "inflated-limit",
  );
});

test("prepared subtitles reject empty archives", () => {
  assert.throws(
    () => extractSafeSubtitleEntries(zipSync({ "readme.txt": strToU8("nothing here") })),
    (error: unknown) => reasonOf(error) === "empty-archive",
  );
});

test("prepared subtitles reject a truncated ZIP envelope", async () => {
  const truncated = zipSync({ "subtitle.srt": strToU8(english) }).subarray(0, 30);
  await assert.rejects(
    () =>
      prepareSubtitleBytes(
        "https://example.test/truncated.zip",
        truncated,
        {},
        { createPlayable: playable },
      ),
    (error: unknown) => reasonOf(error) === "invalid-archive",
  );
});

test("prepared subtitles reject damaged text even when cue syntax still parses", async () => {
  const damaged = strToU8(english.replace("Hello", "\uFFFDello"));
  await assert.rejects(
    () =>
      prepareSubtitleBytes(
        "https://example.test/damaged.srt",
        damaged,
        { format: "srt", language: "en" },
        { createPlayable: playable },
      ),
    (error: unknown) => reasonOf(error) === "decode-unhealthy",
  );
});

test("raw subtitle preparation honors a trusted format hint and the per-file byte cap", async () => {
  const hinted = await prepareSubtitleBytes(
    "https://example.test/download?id=42",
    strToU8(english),
    { format: "srt", language: "en", filename: "download" },
    { createPlayable: playable },
  );
  assert.equal(hinted.format, "srt");

  await assert.rejects(
    () =>
      prepareSubtitleBytes(
        "https://example.test/oversize.srt",
        strToU8(english),
        { format: "srt" },
        { createPlayable: playable, limits: { subtitleFileBytes: 8 } },
      ),
    (error: unknown) => reasonOf(error) === "subtitle-limit",
  );
});

test("save preparation accepts an already-local data subtitle without a network refetch", async () => {
  const url = `data:text/plain;charset=utf-8,${encodeURIComponent(english)}`;
  const prepared = await prepareSubtitleForSave(url, {
    title: "local-subtitle.srt",
    lang: "en",
    format: "srt",
  });
  try {
    assert.equal(prepared.originalUrl, url);
    assert.equal(prepared.format, "srt");
    assert.equal(prepared.cues.length, 2);
  } finally {
    prepared.cleanup();
  }
});

test("Arabic ASS preparation preserves the complete styled document", async () => {
  const prepared = await prepareSubtitleBytes(
    "https://example.test/arabic.ass",
    strToU8(ARABIC_ASS),
    { format: "ass", language: "ar" },
    { createPlayable: playable },
  );

  assert.equal(prepared.format, "ass");
  assert.equal(prepared.text, ARABIC_ASS);
  assert.match(prepared.text, /Style: Default,Vazirmatn/);
  assert.match(prepared.text, /Speaker,0,0,20,,\{\\an8\}/);
  assert.match(prepared.text, /karaoke,\{\\k20\}/);
});

test("multilingual archives choose language, episode, and release deterministically", async () => {
  const archive = zipSync({
    "Show.S02E04.WEB-DL-GROUP.en.srt": strToU8(english),
    "Show.S02E05.BluRay.ara.srt": strToU8(arabic),
    "Show.S02E05.WEB-DL-GROUP.ar.srt": strToU8(arabic),
  });
  const prepared = await prepareSubtitleBytes(
    "https://example.test/subtitle.zip",
    archive,
    {
      language: "ar",
      season: 2,
      episode: 5,
      release: "Show.S02E05.1080p.WEB-DL-GROUP",
      filename: "Show.S02E05.1080p.WEB-DL-GROUP.mkv",
    },
    { createPlayable: playable },
  );

  assert.equal(prepared.rawFilename, "Show.S02E05.WEB-DL-GROUP.ar.srt");
  assert.equal(prepared.archive, true);
  assert.equal(prepared.format, "srt");
  assert.equal(prepared.cues.length, 2);
  assert.match(prepared.text, /مرحبا/);
});

test("multilingual archives use central language aliases beyond the original shortlist", async () => {
  const archive = zipSync({
    "Show.S01E01.French.srt": strToU8(english.replace("Hello", "Bonjour")),
    "Show.S01E01.ger.srt": strToU8(english.replace("Hello", "Hallo")),
  });
  const prepared = await prepareSubtitleBytes(
    "https://example.test/multilingual.zip",
    archive,
    { language: "German", season: 1, episode: 1 },
    { createPlayable: playable },
  );

  assert.equal(prepared.rawFilename, "Show.S01E01.ger.srt");
  assert.match(prepared.text, /Hallo/);
});

test("multilingual archives recognize an Arabic self-name through central normalization", async () => {
  const archive = zipSync({
    "Show.S01E01.english.srt": strToU8(english),
    "Show.S01E01.العربية.srt": strToU8(arabic),
  });
  const prepared = await prepareSubtitleBytes(
    "https://example.test/arabic-pack.zip",
    archive,
    { language: "ar", season: 1, episode: 1 },
    { createPlayable: playable },
  );

  assert.equal(prepared.rawFilename, "Show.S01E01.العربية.srt");
});

test("autosync hash swaps use safe archive preparation", async () => {
  const archive = zipSync({ "Movie.2026.WEB-DL.en.srt": strToU8(manyCues) });
  const resolved = await resolveSwapCues(
    { url: dataUrl("application/zip", archive) },
    { apiKey: "", userAgent: "Harbor-Test" },
  );

  assert.equal(resolved?.cues.length, 24);
  assert.equal(resolved?.cueText[0], "Dialogue line 1");
});

test("autosync consensus candidates use safe archive preparation", async () => {
  const archive = zipSync({ "Movie.2026.WEB-DL.en.srt": strToU8(manyCues) });
  const candidate = await prepareConsensusCandidate(
    {
      id: "archive-result",
      url: dataUrl("application/zip", archive),
      lang: "en",
      source: "subdl",
      release: "Movie.2026.WEB-DL",
      archive: true,
    },
    5_000,
    {
      mediaUrl: "https://example.test/video.mkv",
      sourceKind: "http",
      durationSec: 120,
      cues: [],
      languages: ["en"],
      subtitleLanguage: "en",
      audioLanguage: "en",
      meta: { season: 1, episode: 1 },
    },
  );

  assert.equal(candidate?.seq.lines.length, 24);
  assert.equal(candidate?.format, "srt");
});

function fakePrepared(label: string): PreparedSubtitle {
  return {
    originalUrl: label,
    playableUrl: label,
    format: "srt",
    cues: [],
    text: "",
    encoding: "utf-8",
    encodingHealth: 1,
    encodingDiagnostics: [],
    archive: false,
    cleanup: () => {},
  };
}

test("top candidate preparation preserves rank when promises complete out of order", async () => {
  const gates = new Map(
    ["first", "second", "third"].map((c) => [c, Promise.withResolvers<void>()]),
  );
  const completed: string[] = [];
  const pending = prepareRankedSubtitleCandidates(
    ["first", "second", "third", "fourth"],
    async (candidate) => {
      await gates.get(candidate)!.promise;
      completed.push(candidate);
      return fakePrepared(candidate);
    },
  );
  for (const candidate of ["second", "third", "first"]) {
    gates.get(candidate)!.resolve();
    await Promise.resolve();
  }
  const results = await pending;

  assert.deepEqual(completed, ["second", "third", "first"]);
  assert.deepEqual(
    results.map((result) => result.candidate),
    ["first", "second", "third"],
  );
  assert.equal(results[0].status, "prepared");
  if (results[0].status === "prepared") assert.equal(results[0].prepared.originalUrl, "first");
});

test("native prepared subtitle files use private per-file storage", async () => {
  const calls: [string, string, Record<string, unknown> | undefined][] = [];
  const fs = {
    mkdir: async (path: string, options?: Record<string, unknown>) => {
      calls.push(["mkdir", path, options]);
    },
    writeFile: async (path: string, _bytes: Uint8Array, options?: Record<string, unknown>) => {
      calls.push(["writeFile", path, options]);
    },
    remove: async (path: string, options?: Record<string, unknown>) => {
      calls.push(["remove", path, options]);
    },
  };
  const native = loadModule(
    "src/lib/subtitles/prepare.ts",
    {
      "@/lib/safe-fetch": { safeFetchBytes: async () => new Response() },
      "@/lib/uuid": { randomUuid },
      "./language": language,
      "./encoding": encoding,
      "./parser": parser,
      "@tauri-apps/api/path": {
        tempDir: async () => "T",
        join: async (...parts: string[]) => parts.join("/"),
      },
      "@tauri-apps/plugin-fs": fs,
    },
    { window: { __TAURI_INTERNALS__: {} } },
  );
  const prepared = await native.prepareSubtitleBytes(
    "https://example.test/a.srt",
    strToU8(english),
    { format: "srt", language: "en" },
  );
  const [parent, mkdir, write] = calls;
  assert.deepEqual(parent, ["mkdir", "T/harbor-subs/prepared", { recursive: true, mode: 0o700 }]);
  assert.equal(mkdir[0], "mkdir");
  assert.match(mkdir[1], /^T\/harbor-subs\/prepared\/[^/]+$/, "each file gets its own folder");
  assert.deepEqual(mkdir[2], { mode: 0o700 });
  assert.deepEqual(write, [
    "writeFile",
    `${mkdir[1]}/subtitle.srt`,
    { createNew: true, mode: 0o600 },
  ]);
  assert.equal(prepared.playableUrl, write[1]);
  prepared.cleanup();
  assert.deepEqual(calls[3], ["remove", mkdir[1], { recursive: true }]);
});

function nativePreparation(
  fail: "tempDir" | "emptyTempDir" | "blankTempDir" | "mkdir" | "write" | "both" | "fetch",
) {
  const writes: string[] = [];
  const removed: string[] = [];
  const writtenBytes: Uint8Array[] = [];
  let downloads = 0;
  const native = loadModule(
    "src/lib/subtitles/prepare.ts",
    {
      "@/lib/uuid": { randomUuid },
      "@/lib/safe-fetch": {
        safeFetchBytes: async () => {
          downloads++;
          if (fail === "fetch") throw new TypeError("offline");
          return new Response(arabic);
        },
      },
      "./language": language,
      "./encoding": encoding,
      "./parser": parser,
      "@tauri-apps/api/path": {
        tempDir: async () => {
          if (fail === "tempDir") throw new Error("temp path unavailable");
          if (fail === "blankTempDir") return "  ";
          return fail === "emptyTempDir" ? "" : "T";
        },
        appDataDir: async () => "A",
        join: async (...parts: string[]) => parts.join("/"),
      },
      "@tauri-apps/plugin-fs": {
        mkdir: async (path: string) => {
          if (fail === "mkdir" && path.startsWith("T/")) throw new Error("access denied");
        },
        writeFile: async (path: string, bytes: Uint8Array) => {
          writes.push(path);
          writtenBytes.push(bytes);
          if (fail === "both" || (fail === "write" && path.startsWith("T/"))) {
            throw new Error("write failed at private path");
          }
        },
        remove: async (path: string) => {
          removed.push(path);
        },
      },
    },
    { window: { __TAURI_INTERNALS__: {} } },
  );
  return {
    run: () => native.prepareSubtitle({ url: "https://example.test/ar.srt", language: "ar" }),
    downloads: () => downloads,
    writes,
    removed,
    writtenBytes,
  };
}

test("native preparation retries local storage with the same validated Arabic bytes", async () => {
  for (const failure of ["tempDir", "emptyTempDir", "blankTempDir", "mkdir", "write"] as const) {
    const h = nativePreparation(failure);
    const result = await h.run();
    assert.equal(h.downloads(), 1);
    assert.equal(result.cues.length, 2);
    assert.match(result.playableUrl, /^A\/harbor-subs\/prepared\/[^/]+\/subtitle\.srt$/);
    assert.equal(h.writes.at(-1), result.playableUrl);
    assert.deepEqual(h.writtenBytes.at(-1), strToU8(arabic));
    assert.equal(h.removed.length, failure === "write" ? 1 : 0);
    result.cleanup();
    result.cleanup();
    assert.deepEqual(
      h.removed,
      h.writes.map((file) => file.slice(0, file.lastIndexOf("/"))),
    );
  }
});

test("native preparation distinguishes storage failures from transport failures", async () => {
  const disk = nativePreparation("both");
  await assert.rejects(disk.run(), { reason: "storage-error", message: "subtitle storage failed" });
  assert.equal(disk.downloads(), 1);
  assert.equal(disk.writes.length, 2);
  assert.equal(disk.removed.length, 2);

  const network = nativePreparation("fetch");
  await assert.rejects(network.run(), { reason: "network-error" });
  assert.equal(network.downloads(), 1);
  assert.deepEqual(network.writes, []);
});

test("a temporary subtitle goes to app data when the temp path is empty", async () => {
  for (const empty of ["", "  "]) {
    const written: string[] = [];
    const temp = loadModule("src/lib/subtitles/temp-file.ts", {
      "@tauri-apps/api/core": {
        invoke: async (_: string, args: { path: string }) => void written.push(args.path),
      },
      "@tauri-apps/api/path": {
        tempDir: async () => empty,
        appDataDir: async () => "A",
        join: async (...parts: string[]) => parts.join("/"),
      },
    });
    const path = await temp.writeTempSubtitle("x.srt", english, () => true);
    assert.equal(path, "A/harbor-subs/prepared/x.srt");
    assert.deepEqual(written, [path]);
  }
});

test("each prepared subtitle gets its own folder", async () => {
  const h = nativePreparation("tempDir");
  const first = await h.run();
  const second = await h.run();
  assert.notEqual(first.playableUrl, second.playableUrl);
});

test("a page that cannot make subtitle URLs reports not-supported, not a storage failure", async () => {
  const web = loadModule(
    "src/lib/subtitles/prepare.ts",
    {
      "@/lib/safe-fetch": { safeFetchBytes: async () => new Response() },
      "@/lib/uuid": { randomUuid },
      "./language": language,
      "./encoding": encoding,
      "./parser": parser,
    },
    { window: {}, Blob: undefined },
  );
  await assert.rejects(
    web.prepareSubtitleBytes("https://example.test/a.srt", strToU8(english), {
      format: "srt",
      language: "en",
    }),
    { reason: "not-supported" },
  );
});

test("the native shells sweep leftover prepared subtitles at startup", () => {
  // Rust source: nothing here can run it, so the wiring lines stay text checks.
  const rust = (file: string) =>
    readFileSync(new URL(`../src-tauri/src/${file}`, import.meta.url), "utf8")
      .replace(/\/\/.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(rust("temp_prune.rs"), /sweep_prepared_subtitles\(&dir\);/);
  for (const shell of ["lib.rs", "mobile.rs"]) {
    const swept = /\btemp_prune::sweep_app_data\(&handle\)/.test(rust(shell));
    assert.ok(swept, `${shell} sweeps the app data folder`);
  }
});
