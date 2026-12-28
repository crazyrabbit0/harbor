import { useEffect, useState } from "react";
import type { Addon } from "@/lib/addons";
import { narrowMediaType, isAddonNativeMeta, type Meta } from "@/lib/cinemeta";
import { animeKitsuMeta } from "@/lib/providers/anime-kitsu-addon";
import { externalToKitsu, kitsuToImdb } from "@/lib/providers/anime-mapping";
import { tmdbImdbId } from "@/lib/providers/tmdb";
import {
  findImdbByTitle,
  namedImdbId,
  needsImdbId,
  releaseOf,
  titleLookupNeeded,
} from "@/lib/streams/title-imdb-lookup";
import type { PlayEpisode } from "@/lib/view";

/** `pending` is true while a title no addon can stream by its own id is being looked up by name. */
export type ResolvedImdb = { id: string | null; verified: boolean; pending: boolean };

const UNRESOLVED: ResolvedImdb = { id: null, verified: false, pending: false };
const SEARCHING: ResolvedImdb = { id: null, verified: false, pending: true };

export function useImdbId(
  meta: Meta,
  tmdbKey: string | undefined,
  addons: Addon[] | null,
  episode?: PlayEpisode,
): ResolvedImdb {
  const [resolved, setResolved] = useState<ResolvedImdb>(UNRESOLVED);
  const [titleMatch, setTitleMatch] = useState<{ key: string; id: string | null } | null>(null);
  const byTitle = addons !== null && titleLookupNeeded(meta, addons, episode);
  const release = byTitle ? releaseOf(meta) : undefined;
  const titleKey = byTitle ? JSON.stringify([meta.id, meta.type, meta.name, release]) : null;
  useEffect(() => {
    if (titleKey === null) return;
    let cancelled = false;
    void findImdbByTitle(narrowMediaType(meta.type), meta.name, release).then((id) => {
      if (!cancelled) setTitleMatch({ key: titleKey, id });
    });
    return () => {
      cancelled = true;
    };
  }, [titleKey]);
  useEffect(() => {
    let cancelled = false;
    const set = (r: Pick<ResolvedImdb, "id" | "verified">) => {
      if (!cancelled) setResolved({ id: r.id, verified: r.verified, pending: false });
    };
    if (meta.id.startsWith("tt")) {
      set({ id: meta.id, verified: true });
      return;
    }
    const extMatch = meta.id.match(/^(kitsu|mal|anilist|anidb):(\d+)$/);
    if (extMatch) {
      (async () => {
        const source = extMatch[1] === "mal" ? "myanimelist" : extMatch[1];
        const rawId = parseInt(extMatch[2], 10);
        let kitsuId = source === "kitsu" ? rawId : null;
        if (source !== "kitsu" && Number.isFinite(rawId)) {
          kitsuId = await externalToKitsu(source, rawId).catch(() => null);
        }

        if (kitsuId && Number.isFinite(kitsuId)) {
          const addonRes = await animeKitsuMeta(`kitsu:${kitsuId}`).catch(() => null);
          if (addonRes?.imdb_id) {
            set({ id: addonRes.imdb_id, verified: true });
            return;
          }
          const fromXml = await kitsuToImdb(kitsuId).catch(() => null);
          set(fromXml ? { id: fromXml, verified: true } : UNRESOLVED);
          return;
        }
        set(UNRESOLVED);
      })();
      return () => {
        cancelled = true;
      };
    }
    if (isAddonNativeMeta(meta)) {
      set(UNRESOLVED);
      return;
    }
    (async () => {
      if (tmdbKey) {
        const id = await tmdbImdbId(tmdbKey, meta.id).catch(() => null);
        if (id) {
          set({ id, verified: true });
          return;
        }
      }
      const type = narrowMediaType(meta.type);
      const id = await findImdbByTitle(type, meta.name, meta.releaseInfo);
      set(id ? { id, verified: false } : UNRESOLVED);
    })();
    return () => {
      cancelled = true;
    };
  }, [meta.id, meta.type, meta.addonOrigin?.id, tmdbKey]);
  if (addons !== null && needsImdbId(meta, addons, episode)) {
    const id = namedImdbId(meta);
    if (id) return { id, verified: true, pending: false };
  }
  if (titleKey === null) return resolved;
  if (titleMatch?.key !== titleKey) return SEARCHING;
  return { id: titleMatch.id, verified: false, pending: false };
}
