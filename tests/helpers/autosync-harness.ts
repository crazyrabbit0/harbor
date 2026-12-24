import { emptySnapshot } from "../../src/lib/player/bridge.ts";
import * as subtitleFps from "../../src/lib/player/subtitle-fps.ts";
import { randomUuid } from "../../src/lib/uuid.ts";
import { hookHarness, loadModule } from "./hook-harness.ts";

const noop = () => {};
const cues = Array.from({ length: 6 }, (_, i) => ({ start: i * 5, end: i * 5 + 2, text: `${i}` }));
const refuse = { decision: { decision: "refuse", reason: "fixture", pCorrect: 0 }, tiersRun: [] };

/** Runs use-auto-sync with a scripted pipeline outcome and FPS reset; `calls` records bridge writes. */
export function autoSyncHarness(
  options: {
    outcome?: unknown;
    resetFps?: () => Promise<void>;
    /** Selected track URL the bridge reports (default an .srt). */
    trackUrl?: string;
    /** false routes every candidate through the structural rewrite path. */
    delayOnly?: boolean;
    /** Makes every write to the temp folder fail, once the promise settles when it is one. */
    tempFails?: boolean | Promise<void>;
    /** While it returns true, no write succeeds anywhere. */
    diskFull?: () => boolean;
    /** Makes the player refuse every added subtitle. */
    addFails?: boolean;
    /** Plays a torrent, whose outcomes arrive only through `deliver`. */
    torrent?: boolean;
  } = {},
) {
  let deliver: (outcome: unknown) => void = noop;
  const runs: boolean[] = [];
  const calls: string[] = [];
  const added: string[] = [];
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
        crowdConfigFromSettings: () => null,
        reportCrowdFeedback: noop,
        reportVerifiedSync: noop,
      },
      "@/lib/subtitles/autosync/torrent-sync": {
        classifyTorrentSource: () => (options.torrent ? "torrent" : "direct"),
        scheduleProgressiveTorrentSync: (args: { onOutcome: typeof deliver }) => {
          deliver = args.onOutcome;
          return { stop: noop };
        },
        sourceKindFor: () => "http",
      },
      "@/lib/subtitles/autosync/opensubtitles": { resolveSwapCues: async () => null },
      "@/lib/subtitles/autosync/fp-gate": { isDelayOnlyTransform: () => options.delayOnly ?? true },
      "@/lib/subtitles/autosync/html5-sync": { transformCues: (c: unknown) => c },
      "@/lib/subtitles/autosync/drift-monitor": {
        DriftMonitor: class {},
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
        outcomeScore: () => 0,
        toDriftState: () => ({}),
      },
    },
    { window: {} },
  );
  const bridge = {
    getSelectedTrackCues: () => cues,
    getSelectedTrackUrl: () => options.trackUrl ?? "https://subs.test/track.srt",
    setSubDelay: (sec: number) => calls.push(`delay ${sec}`),
    setSubtitleTrack: (id: string) => calls.push(`track ${id}`),
    addSubtitle: async (path: string) => (calls.push("add"), added.push(path), !options.addFails),
  };
  const bridgeRef = { current: bridge };
  const settings = {
    subtitleAutoSync: true,
    preferredSubLangs: [],
    autoSyncApplyStructural: false,
  };
  const render = (
    url: string,
    track: { id: string; lang: string; externalFilename?: string },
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
      settings,
      authKey: null,
      subtitlePreflightSettled: true,
    });
  return {
    runs,
    calls,
    added,
    written,
    render,
    deliver: (outcome: unknown) => deliver(outcome),
  };
}
