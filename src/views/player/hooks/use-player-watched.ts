import { useEffect, useState, useSyncExternalStore } from "react";
import type { Meta } from "@/lib/cinemeta";
import { getEpisodeProgress } from "@/lib/episode-progress";
import { manualWatchedVersion, subscribeManualWatched } from "@/lib/manual-watched";
import { loadSimklWatchedMap, simklWatchedForId } from "@/lib/simkl/list-status";
import { useSimkl } from "@/lib/simkl/provider";
import { resolveMeta } from "@/lib/meta-resource";
import { readAtVersion } from "@/lib/read-at-version";
import { libraryGetOne } from "@/lib/stremio";
import { decodeWatchedEpisodes } from "@/lib/stremio-watched";
import { fetchWatchedKeySet } from "@/lib/trakt/history";
import { useTrakt } from "@/lib/trakt/provider";
import type { PlayEpisode } from "@/lib/view";

const NONE_SEEN: Set<string> = new Set();

export function usePlayerWatched(params: {
  meta: Meta;
  authKey: string | null;
  imdbId: string | null;
  imdbIdVerified: boolean | undefined;
  enabled: boolean;
}): { watchedFor: (ep: PlayEpisode) => boolean } {
  const { meta, authKey, enabled } = params;
  const imdbId = params.imdbIdVerified === false ? null : params.imdbId;
  const { isConnected: traktConnected } = useTrakt();
  const { isConnected: simklConnected } = useSimkl();
  const manualWatchedVer = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const [traktWatched, setTraktWatched] = useState<Set<string>>(() => new Set());
  const [simklSeen, setSimklSeen] = useState({ title: "", episodes: NONE_SEEN });
  const simklTitle = `${meta.id}|${imdbId ?? ""}`;
  const simklWatched = simklSeen.title === simklTitle ? simklSeen.episodes : NONE_SEEN;
  const [stremioWatched, setStremioWatched] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!enabled || !traktConnected) return;
    let cancelled = false;
    fetchWatchedKeySet()
      .then((s) => {
        if (!cancelled) setTraktWatched(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, traktConnected, meta.id]);

  useEffect(() => {
    if (!enabled || !simklConnected) return;
    let cancelled = false;
    loadSimklWatchedMap()
      .then((m) => {
        if (!cancelled)
          setSimklSeen({ title: simklTitle, episodes: simklWatchedForId(m, imdbId, meta.id) });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, simklConnected, meta.id, imdbId, simklTitle]);

  useEffect(() => {
    if (!enabled || !authKey) return;
    let cancelled = false;
    void (async () => {
      const item = await libraryGetOne(authKey, meta.id).catch(() => null);
      const watched = item?.state?.watched;
      if (!watched || cancelled) return;
      const full = await resolveMeta(authKey, "series", meta.id).catch(() => null);
      const keys = await decodeWatchedEpisodes(watched, full?.videos);
      if (!cancelled) setStremioWatched(keys);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, authKey, meta.id]);

  const imdbKey = meta.id.startsWith("tt") ? meta.id : imdbId;
  const watchedFor = readAtVersion(
    manualWatchedVer,
    () =>
      (ep: PlayEpisode): boolean =>
        getEpisodeProgress(
          meta.id,
          ep.season,
          ep.episode,
          null,
          imdbKey,
          traktWatched,
          stremioWatched,
          undefined,
          simklWatched,
        ).watched,
  );

  return { watchedFor };
}
