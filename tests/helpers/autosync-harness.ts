import { emptySnapshot } from "../../src/lib/player/bridge.ts";
import * as subtitleFps from "../../src/lib/player/subtitle-fps.ts";
import { isDelayOnlyTransform } from "../../src/lib/subtitles/autosync/fp-gate.ts";
import { randomUuid } from "../../src/lib/uuid.ts";
import { outcomeScore } from "../../src/views/player/hooks/use-auto-sync.helpers.ts";
import { hookHarness, loadModule } from "./hook-harness.ts";

const noop = () => {};
const cues = Array.from({ length: 6 }, (_, i) => ({ start: i * 5, end: i * 5 + 2, text: `${i}` }));
const refuse = { decision: { decision: "refuse", reason: "fixture", pCorrect: 0 }, tiersRun: [] };
const swapCues = {
  cues: cues.map((cue) => [cue.start, cue.end]),
  cueText: cues.map((cue) => cue.text),
};

/** Runs use-auto-sync with a scripted pipeline outcome and FPS reset; `calls` records bridge writes. */
export function autoSyncHarness(
  options: {
    /** What each check returns; a promise keeps the check running until it settles, an Error fails it. */
    outcome?: unknown;
    resetFps?: () => Promise<void>;
    /** Selected track URL the bridge reports (default an .srt). */
    trackUrl?: string;
    /** Makes every write to the temp folder fail, once the promise settles when it is one. */
    tempFails?: boolean | Promise<void>;
    /** While it returns true, no write succeeds anywhere. */
    diskFull?: () => boolean;
    /** The player's answer to an added subtitle (default true). */
    add?: () => boolean | Promise<boolean>;
    /** Plays a torrent, whose outcomes arrive only through `deliver`. */
    torrent?: boolean;
    /** Makes a swapped subtitle's download come back empty. */
    swapFails?: boolean;
    /** Keeps a swapped subtitle's download going until it settles. */
    swapWaits?: Promise<void>;
    /** The setting that starts a check by itself (default true), read on every render. */
    automatic?: boolean;
    /** Turns drift correction on; `monitored` then lists the first cue time each live monitor reads. */
    drift?: boolean;
    /** Runs without a player bridge. */
    noBridge?: boolean;
    /** Makes the bridge hold no cues for the selected track, as for a subtitle it did not prepare. */
    noBridgeCues?: boolean;
  } = {},
) {
  let deliver: (outcome: unknown) => void = noop;
  const runs: boolean[] = [];
  const calls: string[] = [];
  const added: string[] = [];
  const reported: unknown[] = [];
  let stops = 0;
  const monitors: Array<{ getState: () => { cues: typeof cues } }> = [];
  const written: Array<{ path: string; contents: string }> = [];
  const native = {
    "@tauri-apps/api/core": {
      convertFileSrc: (u: string) => u,
      invoke: async (command: string, args?: { path: string; contents: string }) => {
        if (options.tempFails && args?.path.startsWith("/tmp/")) {
          await options.tempFails;
          throw new Error("access denied");
        }
        if (args && options.diskFull?.()) throw new Error("disk full");
        calls.push(command);
        if (args) written.push({ path: args.path, contents: args.contents });
      },
    },
    "@tauri-apps/api/path": {
      join: async (...parts: string[]) => parts.join("/"),
      tempDir: async () => "/tmp",
      appDataDir: async () => "/data",
    },
  };
  const h = hookHarness(
    "src/views/player/hooks/use-auto-sync.ts",
    "useAutoSync",
    {
      ...native,
      "@/lib/subtitles/temp-file": loadModule("src/lib/subtitles/temp-file.ts", native),
      "@/lib/debug": { dwarn: noop },
      "@/lib/uuid": { randomUuid },
      "@/lib/subtitles/parser": { fetchAndParse: async () => cues },
      "@/lib/subtitles/serialize": {
        toSrt: () => (calls.push("serialize srt"), "srt text"),
        toVtt: () => (calls.push("serialize vtt"), "vtt text"),
      },
      "@/lib/subtitles/autosync/pipeline": {
        runAutoSync: async (_ctx: unknown, _ports: unknown, opts: { tryHarder: boolean }) => {
          runs.push(opts.tryHarder);
          if (options.outcome instanceof Error) throw options.outcome;
          return options.outcome ?? { ...refuse, candidate: null };
        },
      },
      "@/lib/subtitles/autosync/context": {
        buildTierPorts: () => ({}),
        defaultOsConfig: () => null,
      },
      "@/lib/subtitles/autosync/pivot-runtime": {
        preferAutoSyncOutcome: (base: unknown) => base,
        runExperimentalPivotAutoSync: async () => null,
      },
      "@/lib/subtitles/autosync/crowd-db": {
        crowdConfigFromSettings: () => ({}),
        reportCrowdFeedback: noop,
        reportVerifiedSync: (_ctx: unknown, transform: unknown) => reported.push(transform),
      },
      "@/lib/subtitles/autosync/torrent-sync": {
        classifyTorrentSource: () => (options.torrent ? "torrent" : "direct"),
        scheduleProgressiveTorrentSync: (args: { onOutcome: typeof deliver }) => {
          deliver = args.onOutcome;
          return { stop: () => stops++ };
        },
        sourceKindFor: () => "http",
      },
      "@/lib/subtitles/autosync/opensubtitles": {
        resolveSwapCues: async () => {
          await options.swapWaits;
          return options.swapFails ? null : swapCues;
        },
      },
      "@/lib/subtitles/autosync/fp-gate": { isDelayOnlyTransform },
      "@/lib/subtitles/autosync/html5-sync": {
        transformCues: (list: typeof cues, by: { offsetSec: number }) =>
          list.map((cue) => ({ ...cue, start: cue.start + by.offsetSec })),
      },
      "@/lib/subtitles/autosync/drift-monitor": {
        DriftMonitor: class {
          deps: (typeof monitors)[number];
          constructor(_ports: unknown, deps: (typeof monitors)[number]) {
            this.deps = deps;
            monitors.push(deps);
          }
          dispose() {
            monitors.splice(monitors.indexOf(this.deps), 1);
          }
        },
        makeTauriDriftPorts: () => ({}),
      },
      "@/lib/player/mpv-properties": {
        resetMpvSubtitleFpsForTransition: options.resetFps ?? (async () => {}),
      },
      "@/lib/player/subtitle-fps": subtitleFps,
      "@/lib/player/sub-format": { isAssTrack: () => false },
      "@/lib/subtitles/autosync/preflight-gate": { automaticAutoSyncMayStart: () => true },
      "./use-auto-sync.helpers": {
        buildContext: () => (options.torrent ? { infoHash: "fixture" } : {}),
        isLoopback: () => false,
        outcomeScore,
        toDriftState: (_snap: unknown, list: unknown) => ({ cues: list }),
      },
    },
    { window: { setInterval: () => 1, clearInterval: noop } },
  );
  const bridge = {
    getSelectedTrackCues: () => (options.noBridgeCues ? null : cues),
    getSelectedTrackUrl: () => options.trackUrl ?? "https://subs.test/track.srt",
    setSubDelay: (sec: number) => calls.push(`delay ${sec}`),
    setSubtitleTrack: (id: string) => calls.push(`track ${id}`),
    addSubtitle: async (path: string) => (
      calls.push("add"),
      added.push(path),
      options.add?.() ?? true
    ),
  };
  const bridgeRef = { current: options.noBridge ? null : bridge };
  const render = (
    url: string,
    track: { id: string; lang?: string; title?: string; externalFilename?: string },
    subDelaySec = 0,
  ) =>
    h.render({
      bridgeRef,
      src: { url, meta: { id: "tt100" } },
      snap: {
        ...emptySnapshot,
        durationSec: 1200,
        subDelaySec,
        subtitleTracks: [{ ...track, external: true, selected: true }],
      },
      engine: "mpv",
      settings: {
        subtitleAutoSync: options.automatic ?? true,
        autoSyncDrift: options.drift ?? false,
        preferredSubLangs: [],
        autoSyncApplyStructural: false,
      },
      authKey: null,
      subtitlePreflightSettled: true,
    });
  return {
    runs,
    calls,
    added,
    written,
    reported,
    monitored: () => monitors.map((deps) => deps.getState().cues[0].start),
    /** How many times a torrent's automatic checks were stopped. */
    stopped: () => stops,
    render,
    deliver: (outcome: unknown) => deliver(outcome),
  };
}
