# src/lib/streams/ (stream pipeline)

TS parse/trust/score/rank, plus the stream-plugin subsystem. The Rust half and the Rust ↔ TS file map are in `harbor-core/AGENTS.md`; the play flow from picker to player is in `src/AGENTS.md`.

## Where to look

| Task                         | Location                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Orchestration                | `pipeline.ts` (`runPipeline`; private `runCorePipeline` invokes `streams_run_pipeline`, TS fallback on any error)                           |
| Parse one stream             | `parser/parser-stream.ts` (`parseStream`); always TS, even on desktop                                                                       |
| Drop fakes and mismatches    | `trust.ts` (`applyTrust`, `Rejection`)                                                                                                      |
| Score and tier               | `scoring/` (`scoreStream`, `rankAndPick`, `computeCorpusStats`; `TIER_ORDER` in `scoring-types.ts`)                                         |
| Fetch from addons            | `addons.ts` (`fetchAddonStreams`)                                                                                                           |
| IMDb id found by name        | `title-imdb-lookup.ts` (`needsImdbId`, `titleLookupNeeded`, `findImdbByTitle`), used by `views/play-picker/use-imdb-id.ts`                  |
| Debrid resolve / cache flags | `resolve.ts` (`resolveStream`, `resolveViaDebrids`), `cached.ts` (`isCached`), `preflight.ts`                                               |
| Safety mode filter           | `mode.ts` (`filterStreamsByMode`)                                                                                                           |
| Anime episode identity       | `anime-identity.ts`, `anime-identity-core.ts`                                                                                               |
| Stream plugins               | `plugins/` (`loadStreamPlugins`, `runStreamPlugin`, `installEntry`, `addStreamRepo`); Android extensions via `plugins/extension/` → capstan |
| Sample payloads              | `__fixtures__/addon-samples.ts` (`ADDON_SAMPLES`), `verify.ts`                                                                              |

## Rules

- Barrels are narrow: `parser.ts` re-exports only `parseStream`/`isTrustedGroup`, `scoring.ts` only the three entry functions and their types. Import penalty helpers from their own file.
- The Off and Show all safety modes bypass the pre-filter as well as the trust checks (`pipeline.ts`); an unknown mode value falls back to the safest one (`mode.ts`).
- An older async parse must never replace a completed picker (`pipeline.ts`); keep the generation check when adding async steps.
- A network-failed AniZip lookup must not stick for the session; only real misses are cached (`anime-identity.ts`).
- A movie or series whose own ids no installed addon declares for streams (`needsImdbId` in `title-imdb-lookup.ts`) is searched with the `imdb_id` its addon names, which counts as verified. Without one it is looked up on Cinemeta by name and year (`releaseOf`: the first of its dates that names one), unless Cinemeta is turned off (`cinemetaEnabled`).
- The addon that listed a title is also known by its address, since the origin of a title from a catalog page names the catalog.
- `useImdbId` reports `pending` during the lookup and `useStreamIds` stays `null`, so a view that builds stream ids passes the addons, the episode and `pending` on. An episode that carries streams of its own (`ownVideo`) keeps to them, the others of that title are looked up.
- Accents, punctuation, "&" and a year in brackets make no difference to a looked-up name. Of several titles that fit, only one that has every accent and sign of the given name counts, as catalogs leave those out but add none; if that leaves more than one, there is no id.
- Streams that only the stand-in IMDb id brought carry `imdbByTitle` and are the only ones of such a title that `pipeline.ts` puts through the title checks.
- An IMDb id found by name has `verified: false`. It may search for streams and subtitles but is never written to a tracker or home server nor used for local files, home-server copies, the original language, subtitle timing, watched ticks, age ratings or to look up reported ads, so a new `PlayerSrc` carries `imdbIdVerified` next to `imdbId`. Only `false` marks a guess: sources saved without the mark count as verified.
- Read a manifest's `idPrefixes` through `lib/addon-id-prefixes.ts`: some addons write a single prefix as text instead of a list. Read its `resources` through `addonResources` (`lib/addon-resources.ts`): some addons put `null` in the list, which crashes a reader that expects a name.
- The addon that listed a series is asked with the episode's id (`catalogEpisodeStreamId`), a plugin with the bare id of its page.
- Title matching is token-exact: "Dune" must not resolve as "Dune Part Two" (`plugins/extension/detail.ts`).
- Plugin request headers must not carry CR, LF, NUL or DEL (`plugins/adapter.ts`).

## Tests

~40 files in `tests/` import from `lib/streams/` (mostly `stream-*`, `stream-plugins-*`, `plugin-*`; `git grep -l lib/streams/ -- tests` finds the rest). They exercise the TS implementation only.
