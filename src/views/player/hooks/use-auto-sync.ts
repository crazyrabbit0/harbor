import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { PlayerBridge, PlayerSnapshot, TrackInfo } from "@/lib/player/bridge";
import type { PlayerSrc } from "@/lib/view";
import type { Settings } from "@/lib/settings";
import { dwarn } from "@/lib/debug";
import { randomUuid } from "@/lib/uuid";
import { fetchAndParse, type SubCue } from "@/lib/subtitles/parser";
import { toSrt, toVtt } from "@/lib/subtitles/serialize";
import { writeTempSubtitle } from "@/lib/subtitles/temp-file";
import {
  runAutoSync,
  type PipelineContext,
  type PipelineOutcome,
} from "@/lib/subtitles/autosync/pipeline";
import { buildTierPorts, defaultOsConfig } from "@/lib/subtitles/autosync/context";
import {
  preferAutoSyncOutcome,
  runExperimentalPivotAutoSync,
} from "@/lib/subtitles/autosync/pivot-runtime";
import {
  crowdConfigFromSettings,
  reportCrowdFeedback,
  reportVerifiedSync,
} from "@/lib/subtitles/autosync/crowd-db";
import {
  classifyTorrentSource,
  scheduleProgressiveTorrentSync,
  sourceKindFor,
  type ProgressiveHandle,
} from "@/lib/subtitles/autosync/torrent-sync";
import { resolveSwapCues, type OsConfig } from "@/lib/subtitles/autosync/opensubtitles";
import {
  isDelayOnlyTransform,
  type SubtitleFormat,
  type SyncTransform,
} from "@/lib/subtitles/autosync/fp-gate";
import { transformCues } from "@/lib/subtitles/autosync/html5-sync";
import {
  DriftMonitor,
  makeTauriDriftPorts,
  type DriftDeps,
} from "@/lib/subtitles/autosync/drift-monitor";
import { resetMpvSubtitleFpsForTransition } from "@/lib/player/mpv-properties";
import {
  buildSubtitleTimingMediaKey,
  isAutoSyncScopeCurrent,
  runAfterSubtitleFpsReset,
} from "@/lib/player/subtitle-fps";
import { isAssTrack } from "@/lib/player/sub-format";
import { automaticAutoSyncMayStart } from "@/lib/subtitles/autosync/preflight-gate";
import { buildContext, isLoopback, outcomeScore, toDriftState } from "./use-auto-sync.helpers";

export type AutoSyncStatus =
  | "idle"
  | "analyzing"
  | "synced"
  | "best-effort"
  | "offer"
  | "declined"
  | "error";

export type AutoSyncHandle = {
  status: AutoSyncStatus;
  offer: PipelineOutcome | null;
  applyOffer: () => void;
  revert: () => void;
  retry: () => void;
  run: () => void;
  stop: () => void;
  feedback: (good: boolean) => void;
};

type SubFmt = SubtitleFormat;
type WritableSubFmt = Extract<SubFmt, "srt" | "vtt">;
type AutoSyncScope = { mediaKey: string; trackId: string };
type AutoSyncFlags = { autoSyncDrift?: boolean };
type SyncReport = { ctx: PipelineContext; transform: SyncTransform; confidence: number };
type SyncSource = {
  cues: SubCue[];
  fmt: SubFmt;
  ctx: PipelineContext;
  checkHarder: () => Promise<PipelineOutcome>;
};
/** The status to show while no sync is on screen. */
type Unsynced = Extract<AutoSyncStatus, "declined" | "error">;
/** One subtitle's check and everything it did to the player. */
type AutoSyncRun = {
  scope: AutoSyncScope;
  subDelayBefore: number;
  /** Whether the user started it, so it goes on when automatic sync is turned off. */
  byHand: boolean;
  /** Set once the player's track or delay was touched. */
  changed: boolean;
  /** Whether the player is adding a synced track. */
  loading: boolean;
  source: SyncSource | null;
  applied: { status: "synced" | "best-effort"; score: number; report: SyncReport | null } | null;
  offer: PipelineOutcome | null;
  /** The checks the run started with, until they are stopped. */
  check: AutoSyncJob | null;
  /** The last thing the user asked for, until it finishes. */
  ask: AutoSyncJob | null;
  /** Outcomes are taken one at a time, in the order they arrive. */
  queue: Promise<void>;
  progressive: ProgressiveHandle | null;
  /** Goes up when the run ends, which drops everything still under way. */
  epoch: number;
};
type AutoSyncJob = {
  run: AutoSyncRun;
  asked: boolean;
  /** Whether it may still touch the player. */
  live: () => boolean;
  /** Whether its result still counts; the last thing the user asked for replaces the ones before it. */
  wanted: () => boolean;
};

const MIN_DURATION_SEC = 60;
const MIN_CUES = 4;
const OFFSET_EPS = 0.25;
const DRIFT_TICK_MS = 4000;

function isSyncedTrack(t: { title?: string } | null | undefined): boolean {
  return /^Synced \((?:SRT|VTT)\)/.test(t?.title ?? "");
}

function autoSyncMediaKey(src: PlayerSrc): string {
  return buildSubtitleTimingMediaKey({
    sourceUrl: src.url,
    mediaId: src.meta.id,
    season: src.episode?.season,
    episode: src.episode?.episode,
  });
}

function autoSyncRunKey(mediaKey: string, trackId: string): string {
  return JSON.stringify([mediaKey, trackId]);
}

export function useAutoSync(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  src: PlayerSrc;
  snap: PlayerSnapshot;
  engine: "html5" | "mpv";
  settings: Settings;
  authKey: string | null;
  subtitlePreflightSettled: boolean;
}): AutoSyncHandle & { suspendForManualTiming: () => void } {
  const { bridgeRef, src, snap, engine, settings, authKey, subtitlePreflightSettled } = params;
  const [status, setStatus] = useState<AutoSyncStatus>("idle");
  const [offer, setOffer] = useState<PipelineOutcome | null>(null);

  const doneKeyRef = useRef<string | null>(null);
  const firedRef = useRef<{ mediaKey: string; langs: Set<string> }>({
    mediaKey: "",
    langs: new Set(),
  });
  const runRef = useRef<AutoSyncRun | null>(null);
  const driftRef = useRef<DriftMonitor | null>(null);
  const driftTimerRef = useRef<number | null>(null);
  const manualTimingMediaRef = useRef<string | null>(null);
  // Render-time mirrors of doneKeyRef and the run's scope, written at the same points; callbacks keep the refs.
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [statusScope, setStatusScope] = useState<AutoSyncScope | null>(null);
  const liveSnapRef = useRef(snap);
  const srcRef = useRef(src);
  const settingsRef = useRef(settings);
  useLayoutEffect(() => {
    liveSnapRef.current = snap;
    srcRef.current = src;
    settingsRef.current = settings;
  }, [snap, src, settings]);

  const flagsRef = useRef<AutoSyncFlags>({});
  useLayoutEffect(() => {
    flagsRef.current = settings as AutoSyncFlags;
  }, [settings]);

  const selected = snap.subtitleTracks.find((t) => t.selected) ?? null;
  const selectedSynced = isSyncedTrack(selected);
  const mediaKey = autoSyncMediaKey(src);
  const automatic = settings.subtitleAutoSync === true;
  const ready =
    engine === "mpv" &&
    automatic &&
    snap.durationSec >= MIN_DURATION_SEC &&
    selected?.external === true &&
    !selectedSynced &&
    automaticAutoSyncMayStart({
      preflightSettled: subtitlePreflightSettled,
      tracks: snap.subtitleTracks,
      selectedLanguage: selected.lang,
    });
  const startKey = ready && selected ? autoSyncRunKey(mediaKey, selected.id) : null;

  const stopDrift = useCallback(() => {
    if (driftTimerRef.current !== null) {
      window.clearInterval(driftTimerRef.current);
      driftTimerRef.current = null;
    }
    driftRef.current?.dispose();
    driftRef.current = null;
  }, []);

  const isCurrentAutoSyncScope = useCallback((scope: AutoSyncScope | null) => {
    if (manualTimingMediaRef.current === autoSyncMediaKey(srcRef.current)) return false;
    const currentSelected =
      liveSnapRef.current.subtitleTracks.find((track) => track.selected) ?? null;
    return isAutoSyncScopeCurrent(scope, {
      mediaKey: autoSyncMediaKey(srcRef.current),
      trackId: currentSelected?.id ?? null,
      syncedTrack: isSyncedTrack(currentSelected),
    });
  }, []);

  const startJob = useCallback(
    (run: AutoSyncRun, asked: boolean): AutoSyncJob => {
      const { epoch } = run;
      const live = () =>
        runRef.current === run && run.epoch === epoch && isCurrentAutoSyncScope(run.scope);
      const job: AutoSyncJob = {
        run,
        asked,
        live,
        wanted: () => live() && (asked ? run.ask : run.check) === job,
      };
      if (asked) run.ask = job;
      else run.check = job;
      return job;
    },
    [isCurrentAutoSyncScope],
  );

  /** Stops the work of the current run; what it applied or offers stays. */
  const endRun = useCallback(() => {
    stopDrift();
    const run = runRef.current;
    if (!run) return;
    run.epoch += 1;
    stopChecks(run);
    run.ask = null;
    // Work the player never answered must not hold up what comes next.
    run.queue = Promise.resolve();
    setOffer(run.offer);
    setStatus((current) => {
      if (run.applied) return run.applied.status;
      if (run.offer) return "offer";
      return current === "analyzing" || current === "offer" ? "idle" : current;
    });
  }, [stopDrift]);

  const startDrift = useCallback(
    ({ run, live }: AutoSyncJob, b: PlayerBridge, cues: SubCue[]) => {
      stopDrift();
      if (flagsRef.current.autoSyncDrift !== true) return;
      const active = srcRef.current;
      const trackKey = autoSyncRunKey(run.scope.mediaKey, run.scope.trackId);
      const ports = makeTauriDriftPorts(active.url, active.headers);
      const deps: DriftDeps = {
        getState: () => toDriftState(liveSnapRef.current, cues, trackKey),
        setSubDelay: (s) => {
          if (!live()) return;
          run.changed = true;
          b.setSubDelay(s);
        },
      };
      const mon = new DriftMonitor(ports, deps);
      driftRef.current = mon;
      driftTimerRef.current = window.setInterval(() => mon.observe(), DRIFT_TICK_MS);
    },
    [stopDrift],
  );

  const applyOutcome = useCallback(
    async (job: AutoSyncJob, o: PipelineOutcome): Promise<Unsynced> => {
      const { run } = job;
      // An offer gets here only when the user took it, so it counts as much as an automatic sync.
      const score = outcomeScore({ ...o, decision: { ...o.decision, decision: "apply" } });
      const held = run.applied?.score ?? -1;
      // The user asked for another result, so one that is just as good counts; a worse one never does.
      if (job.asked ? score < held : score <= held) return "declined";
      const { source } = run;
      const b = bridgeRef.current;
      const t = o.candidate;
      if (!t) return "declined";
      if (!b || !source) return "error";
      let shown = "error" as SubCue[] | Unsynced;
      await afterSubtitleFpsReset(async () => {
        shown = o.subSwap
          ? await applySwap(job, b, o.subSwap, swapConfig(settingsRef.current))
          : await applyTransform(job, b, source, t);
      }, job.wanted);
      if (typeof shown === "string") return shown;
      if (!job.live()) return "error";
      const automatic = o.decision.decision === "apply";
      const reportable = !o.subSwap && t.kind === "affine";
      run.applied = {
        status: automatic && o.bestEffort ? "best-effort" : "synced",
        score,
        report: reportable
          ? { ctx: source.ctx, transform: t, confidence: o.decision.pCorrect }
          : null,
      };
      run.offer = null;
      startDrift(job, b, shown);
      return "declined";
    },
    [bridgeRef, startDrift],
  );

  const handleOutcome = useCallback(
    async (job: AutoSyncJob, o: PipelineOutcome): Promise<Unsynced> => {
      const { run, asked } = job;
      const dec = o.decision.decision;
      dwarn(
        `[auto-sync] decision=${dec} reason="${o.decision.reason}" tiers=[${o.tiersRun.join(",")}] bestEffort=${o.bestEffort ?? false}`,
      );
      if (dec === "apply") return applyOutcome(job, o);
      if (run.applied) return "declined";
      if (dec === "offer") {
        const gain = run.offer ? outcomeScore(o) - outcomeScore(run.offer) : 1;
        if (gain > 0 || (asked && gain === 0)) run.offer = o;
      } else if (asked) {
        run.offer = null;
      }
      return "declined";
    },
    [applyOutcome],
  );

  /** Runs `work` after the outcomes before it, then shows where that leaves the subtitle. */
  const enqueue = useCallback((job: AutoSyncJob, work: () => Promise<Unsynced>): Promise<void> => {
    const { run, asked, wanted } = job;
    run.queue = run.queue.then(async () => {
      if (!wanted()) return;
      const otherwise = await work().catch((error): Unsynced => {
        dwarn("[auto-sync] failed", error);
        return "error";
      });
      if (!wanted()) return;
      if (asked) run.ask = null;
      // Something the user asked for still runs and shows its own result.
      if (run.ask) return;
      setOffer(run.offer);
      setStatus(run.applied?.status ?? (run.offer ? "offer" : otherwise));
    });
    return run.queue;
  }, []);

  const takeOutcome = useCallback(
    async (job: AutoSyncJob, pending: Promise<PipelineOutcome>): Promise<void> => {
      // Only an outcome that arrived takes a place in the queue.
      await pending.catch(() => {});
      await enqueue(job, async () => handleOutcome(job, await pending));
    },
    [enqueue, handleOutcome],
  );

  const beginRun = useCallback(
    (force: boolean): void => {
      const active = srcRef.current;
      const activeSnap = liveSnapRef.current;
      const activeSelected = activeSnap.subtitleTracks.find((t) => t.selected) ?? null;
      if (engine !== "mpv" || activeSnap.durationSec < MIN_DURATION_SEC) return;
      if (!activeSelected || activeSelected.external !== true || isSyncedTrack(activeSelected))
        return;

      const activeMediaKey = autoSyncMediaKey(active);
      if (manualTimingMediaRef.current === activeMediaKey) {
        if (!force) return;
        manualTimingMediaRef.current = null;
      }
      const key = autoSyncRunKey(activeMediaKey, activeSelected.id);
      if (!force && doneKeyRef.current === key) return;

      const cls = classifyTorrentSource(active.url, {
        infoHash: active.streamRef?.infoHash ?? null,
        fileIdx: active.streamRef?.fileIdx ?? null,
      });
      const isTorrent = cls === "torrent";
      if (!isTorrent && isLoopback(active.url)) return;
      const sourceKind = sourceKindFor(cls, active.url);
      const fileIdx = active.streamRef?.fileIdx ?? 0;

      endRun();

      doneKeyRef.current = key;
      setDoneKey(key);
      const run: AutoSyncRun = {
        scope: { mediaKey: activeMediaKey, trackId: activeSelected.id },
        subDelayBefore: activeSnap.subDelaySec,
        byHand: force,
        changed: false,
        loading: false,
        source: null,
        applied: null,
        offer: null,
        check: null,
        ask: null,
        queue: Promise.resolve(),
        progressive: null,
        epoch: 0,
      };
      runRef.current = run;
      setStatusScope(run.scope);
      setOffer(null);
      setStatus("analyzing");

      const job = startJob(run, false);
      const { live } = job;
      const start = async () => {
        const b = bridgeRef.current;
        const cues = b && (await loadCues(b));
        if (!live()) return;
        if (!b || !cues || cues.length < MIN_CUES) {
          setStatus(force ? "error" : "idle");
          return;
        }
        const fmt = formatOf(b, activeSelected);
        const ctx = buildContext(active, activeSnap, sourceKind, cues, {
          language: activeSelected.lang,
          preferredLanguages: settingsRef.current.preferredSubLangs,
          format: fmt,
        });
        const os = defaultOsConfig(settingsRef.current);
        const progressive = isTorrent && !!ctx.infoHash;
        const ports = buildTierPorts(ctx, settingsRef.current, {
          osConfig: os,
          authKey,
          torrent: progressive
            ? { fileIdx, getPositionSec: () => liveSnapRef.current.positionSec }
            : undefined,
        });
        const pipelineOptions = (tryHarder: boolean) => ({
          tryHarder,
          allowStructuralAutoApply: settingsRef.current.autoSyncApplyStructural,
        });
        let pivotPromise: Promise<PipelineOutcome | null> | null = null;
        const resolveOutcome = async (base: PipelineOutcome): Promise<PipelineOutcome> => {
          if (base.decision.decision === "apply") return base;
          try {
            if (!pivotPromise)
              pivotPromise = runExperimentalPivotAutoSync({
                ctx,
                ports,
                settings: settingsRef.current,
                src: active,
                authKey,
              });
            return preferAutoSyncOutcome(base, await pivotPromise);
          } catch (error) {
            dwarn("[auto-sync/pivot] experimental pivot failed", error);
            return base;
          }
        };
        const check = async (tryHarder: boolean) =>
          resolveOutcome(await runAutoSync(ctx, ports, pipelineOptions(tryHarder)));
        run.source = { cues, fmt, ctx, checkHarder: () => check(true) };
        if (!progressive) {
          await takeOutcome(job, check(force));
          return;
        }
        run.progressive = scheduleProgressiveTorrentSync({
          ctx,
          fileIdx,
          basePorts: ports,
          opts: pipelineOptions(force),
          osConfig: os ?? undefined,
          getSnapshot: () => ({
            positionSec: liveSnapRef.current.positionSec,
            durationSec: liveSnapRef.current.durationSec || ctx.durationSec,
          }),
          onOutcome: (o) => void takeOutcome(job, resolveOutcome(o)),
        });
      };
      void afterSubtitleFpsReset(start, live).catch((error) => {
        dwarn("[auto-sync] failed", error);
        if (live()) setStatus("error");
      });
    },
    [engine, bridgeRef, authKey, endRun, startJob, takeOutcome],
  );

  const forgetRun = useCallback(() => {
    endRun();
    runRef.current = null;
    setStatusScope(null);
    setOffer(null);
    setStatus("idle");
  }, [endRun]);

  const revert = useCallback(() => {
    const run = runRef.current;
    const b = bridgeRef.current;
    if (b && run?.changed && isCurrentAutoSyncScope(run.scope)) {
      b.setSubtitleTrack(run.scope.trackId);
      b.setSubDelay(run.subDelayBefore);
    }
    forgetRun();
  }, [bridgeRef, forgetRun, isCurrentAutoSyncScope]);

  // The synced track stands in for the one it was made from, so selecting it does not end the run.
  const selKey =
    engine !== "mpv" || !selected
      ? null
      : selectedSynced
        ? doneKey
        : autoSyncRunKey(mediaKey, selected.id);
  useEffect(() => () => endRun(), [selKey, mediaKey, endRun]);
  useEffect(() => {
    const run = runRef.current;
    if (automatic || !run || run.byHand) return;
    // What the user asked for meanwhile goes on.
    if (run.ask) stopChecks(run);
    // The player selects a loading track whatever happens here, so the original one has to be put back.
    else if (run.loading) revert();
    else endRun();
  }, [automatic, endRun, revert]);
  useEffect(() => {
    if (!startKey) return;
    const snapSel = liveSnapRef.current.subtitleTracks.find((t) => t.selected) ?? null;
    const currentMediaKey = autoSyncMediaKey(srcRef.current);
    const lang = snapSel?.lang ?? "";
    const fired = firedRef.current;
    if (fired.mediaKey !== currentMediaKey) {
      fired.mediaKey = currentMediaKey;
      fired.langs = new Set();
    }
    if (fired.langs.has(lang)) return;
    fired.langs.add(lang);
    beginRun(false);
  }, [startKey, beginRun]);

  const retry = () => {
    const run = runRef.current;
    const source = run?.source;
    if (!run || !source || !isCurrentAutoSyncScope(run.scope)) {
      beginRun(true);
      return;
    }
    const job = startJob(run, true);
    setStatus("analyzing");
    const check = async () => {
      await resetMpvSubtitleFpsForTransition();
      return source.checkHarder();
    };
    void takeOutcome(job, check());
  };

  const run = () => {
    // A sync on screen is only replaced by a better one, never dropped for a new check.
    if (runRef.current?.applied) retry();
    else beginRun(true);
  };

  const suspendForManualTiming = () => {
    // Unlike Stop/Revert, taking manual control must preserve the current offset.
    manualTimingMediaRef.current = autoSyncMediaKey(srcRef.current);
    forgetRun();
  };

  const feedback = (good: boolean) => {
    const s = settingsRef.current;
    if (s.subtitleAutoSyncCrowd === false) return;
    const run = runRef.current;
    const r = run?.applied?.report;
    if (!r || !isCurrentAutoSyncScope(run.scope)) return;
    const cfg = crowdConfigFromSettings(s);
    if (!cfg) return;
    void reportCrowdFeedback(r.ctx.cues, good, cfg);
    if (good) void reportVerifiedSync(r.ctx, r.transform, r.confidence, cfg);
  };

  const applyOffer = () => {
    const run = runRef.current;
    const o = run?.offer;
    if (!run || !o || !isCurrentAutoSyncScope(run.scope)) return;
    const job = startJob(run, true);
    // The panel keeps showing the offer until it is applied; taking it here ignores a second click.
    run.offer = null;
    void enqueue(job, () => applyOutcome(job, o));
  };

  const scopeCurrent = isAutoSyncScopeCurrent(statusScope, {
    mediaKey,
    trackId: selected?.id ?? null,
    syncedTrack: selectedSynced,
  });
  return {
    status: status === "idle" || scopeCurrent ? status : "idle",
    offer: scopeCurrent ? offer : null,
    applyOffer,
    revert,
    retry,
    run,
    stop: revert,
    feedback,
    suspendForManualTiming,
  };
}

/** Runs `action` on mpv's own subtitle FPS unless things moved on; a failed reset throws. */
function afterSubtitleFpsReset(
  action: () => Promise<void>,
  isCurrent: () => boolean,
): Promise<boolean> {
  return runAfterSubtitleFpsReset(
    () => resetMpvSubtitleFpsForTransition(),
    action,
    (error) => {
      throw error;
    },
    isCurrent,
  );
}

function stopChecks(run: AutoSyncRun): void {
  run.check = null;
  run.progressive?.stop();
  run.progressive = null;
}

function swapConfig(settings: Settings): OsConfig {
  return defaultOsConfig(settings) ?? { apiKey: "", userAgent: "Harbor autosync" };
}

/** Returns the cues that are on screen afterwards, before any delay. */
async function applyTransform(
  job: AutoSyncJob,
  b: PlayerBridge,
  { cues, fmt }: SyncSource,
  t: SyncTransform,
): Promise<SubCue[] | Unsynced> {
  const { run } = job;
  if (t.kind === "affine" && isDelayOnlyTransform(t)) {
    if (Math.abs(t.offsetSec) < OFFSET_EPS && !run.changed) return cues;
    run.changed = true;
    b.setSubtitleTrack(run.scope.trackId);
    b.setSubDelay(t.offsetSec);
    return cues;
  }
  if (fmt === "ass" || fmt === "ssa") {
    dwarn(`[auto-sync] ${fmt.toUpperCase()} structural rewrite blocked to preserve formatting`);
    return "declined";
  }
  if (fmt === "unknown") {
    dwarn("[auto-sync] structural rewrite blocked because subtitle format is unknown");
    return "declined";
  }
  const finalCues = transformCues(cues, t);
  return addSyncedTrack(job, b, finalCues, fmt);
}

async function applySwap(
  job: AutoSyncJob,
  b: PlayerBridge,
  subSwap: { url: string; format: WritableSubFmt },
  os: OsConfig,
): Promise<SubCue[] | Unsynced> {
  const swap = await resolveSwapCues(subSwap, os);
  if (!swap || swap.cues.length < MIN_CUES || !job.wanted()) return "error";
  const cues: SubCue[] = swap.cues.map((c, i) => ({
    start: c[0],
    end: c[1],
    text: swap.cueText[i] ?? "",
  }));
  return addSyncedTrack(job, b, cues, subSwap.format);
}

async function addSyncedTrack(
  { run, live, wanted }: AutoSyncJob,
  b: PlayerBridge,
  cues: SubCue[],
  fmt: WritableSubFmt,
): Promise<SubCue[] | Unsynced> {
  if (cues.length === 0) return "error";
  const text = fmt === "vtt" ? toVtt(cues) : toSrt(cues);
  const filePath = await writeTempSubtitle(`autosync-${randomUuid()}.${fmt}`, text, wanted);
  if (!filePath || !wanted()) return "error";
  const changedBefore = run.changed;
  // Set before the player answers, so stopping meanwhile puts the original track back.
  run.changed = true;
  run.loading = true;
  const added = await b
    .addSubtitle(filePath, undefined, `Synced (${fmt.toUpperCase()})`, true)
    .catch(() => false);
  run.loading = false;
  // From here on the player shows the new track, so only leaving the subtitle stops this.
  if (!live()) return "error";
  if (!added) {
    run.changed = changedBefore;
    return "error";
  }
  b.setSubDelay(0);
  return cues;
}

async function loadCues(b: PlayerBridge): Promise<SubCue[] | null> {
  const inline = b.getSelectedTrackCues();
  if (inline && inline.length > 0) return inline;
  const raw = b.getSelectedTrackUrl();
  if (!raw) return null;
  const readable = /^(https?|blob|data|tauri|asset):/i.test(raw) ? raw : safeConvert(raw);
  if (!readable) return null;
  try {
    return await fetchAndParse(readable);
  } catch {
    return null;
  }
}

function safeConvert(url: string): string | null {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      return convertFileSrc(url);
    } catch {
      return null;
    }
  }
  return null;
}

function formatOf(b: PlayerBridge, track: TrackInfo | null): SubFmt {
  const source = [b.getSelectedTrackUrl(), track?.externalFilename, track?.title]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  if (/\.ssa(?:$|[?#\s])/i.test(source) || /\bSSA\b/i.test(track?.codec ?? "")) return "ssa";
  if (/\.ass(?:$|[?#\s])/i.test(source) || isAssTrack(track)) return "ass";
  if (/\.vtt(?:$|[?#\s])/i.test(source) || /WEBVTT|\bVTT\b/i.test(track?.codec ?? "")) {
    return "vtt";
  }
  if (/\.srt(?:$|[?#\s])/i.test(source) || /SUBRIP|\bSRT\b/i.test(track?.codec ?? "")) {
    return "srt";
  }
  return "unknown";
}
