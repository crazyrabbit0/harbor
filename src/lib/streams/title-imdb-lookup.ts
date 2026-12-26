import { idPrefixList } from "@/lib/addon-id-prefixes";
import type { Addon } from "@/lib/addons";
import { lruGet, lruSet } from "@/lib/cache";
import { hasEmbeddedStreams, isAddonNativeMeta, type Meta } from "@/lib/cinemeta";
import { safeFetch } from "@/lib/safe-fetch";
import { isRetiredTorboxAddon, isStatusOnlyAddon, isStremioLocalAddon } from "./addon-detect";
import { PLUGIN_ADDON_PREFIX } from "./plugins/extension/catalogue-base";
import { isCapstanId } from "./plugins/extension/detail";

export type TitleSearchEntry = { id?: string; name?: string; releaseInfo?: string };

// The picker waits for the search, so a slow answer counts as no match.
const SEARCH_LIMIT_MS = 5_000;
const MAX_FOUND = 200;
const found = new Map<string, string>();

function streamsOwnId(addon: Addon, meta: Meta): boolean {
  // These are never asked for streams.
  if (isStatusOnlyAddon(addon) || isStremioLocalAddon(addon) || isRetiredTorboxAddon(addon)) {
    return false;
  }
  const { id, resources, idPrefixes } = addon.manifest;
  return (resources ?? []).some((resource) => {
    const named = typeof resource === "string";
    if ((named ? resource : resource.name) !== "stream") return false;
    // The addon that listed the title is asked with the title's own id whatever its prefixes say.
    if (id === meta.addonOrigin?.id) return true;
    const prefixes = idPrefixList((named ? undefined : resource.idPrefixes) ?? idPrefixes);
    return prefixes.some((prefix) => !!prefix && meta.id.startsWith(prefix));
  });
}

/** Whether an addon's title can only be streamed after finding its IMDb id by name and year. */
export function titleLookupNeeded(meta: Meta, addons: readonly Addon[]): boolean {
  if (meta.type !== "movie" && meta.type !== "series") return false;
  if (!isAddonNativeMeta(meta) || hasEmbeddedStreams(meta.videos)) return false;
  // Anime ids have their own mapping to IMDb.
  if (/^(anilist|anidb):/.test(meta.id)) return false;
  if (isCapstanId(meta.id) || meta.addonOrigin?.base?.startsWith(PLUGIN_ADDON_PREFIX)) return false;
  return addons.length > 0 && !addons.some((addon) => streamsOwnId(addon, meta));
}

/** The IMDb id a title's streams are searched with because its own id streams nowhere. */
export function imdbIdFoundByTitle(
  meta: Meta,
  addons: readonly Addon[] | null,
  imdbId: string | null,
): string | undefined {
  return imdbId && addons && titleLookupNeeded(meta, addons) ? imdbId : undefined;
}

function yearOf(releaseInfo: unknown): number | null {
  return Number(/\b(?:18|19|20)\d{2}\b/.exec(String(releaseInfo ?? ""))?.[0]) || null;
}

/** The IMDb id of the entry with this exact name, or null when it stays open which one is meant. */
export function pickImdbByTitle(
  entries: readonly (TitleSearchEntry | null)[],
  name: string,
  releaseInfo: string | undefined,
): string | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const named = new Map<string, Array<number | null>>();
  for (const entry of entries) {
    if (typeof entry?.id !== "string" || !/^tt\d+$/.test(entry.id)) continue;
    if (typeof entry.name !== "string" || entry.name.trim().toLowerCase() !== wanted) continue;
    named.set(entry.id, [...(named.get(entry.id) ?? []), yearOf(entry.releaseInfo)]);
  }
  const single = (ids: string[]) => (ids.length === 1 ? ids[0] : null);
  const year = yearOf(releaseInfo);
  if (year == null) return single([...named.keys()]);
  const yearsOff = (distance: number) =>
    [...named.keys()].filter((id) =>
      named.get(id)?.some((y) => y != null && Math.abs(y - year) === distance),
    );
  const exact = yearsOff(0);
  return single(exact.length > 0 ? exact : yearsOff(1));
}

async function searchCinemeta(
  type: "movie" | "series",
  name: string,
  releaseInfo: string | undefined,
): Promise<string | null> {
  // Sent without a signal, since safeFetch only shares requests that have none.
  const res = await safeFetch(
    `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(name)}.json`,
  );
  if (!res.ok) return null;
  const { metas } = (await res.json()) as { metas?: unknown };
  return Array.isArray(metas) ? pickImdbByTitle(metas, name, releaseInfo) : null;
}

/** Searches Cinemeta for a title's IMDb id; a failed or slow search answers null and is not remembered. */
export async function findImdbByTitle(
  type: "movie" | "series",
  name: string,
  releaseInfo: string | undefined,
): Promise<string | null> {
  if (!name?.trim()) return null;
  const key = JSON.stringify([type, name.trim().toLowerCase(), yearOf(releaseInfo)]);
  const known = lruGet(found, key);
  if (known) return known;
  const search = searchCinemeta(type, name, releaseInfo).then(
    (id) => {
      if (id) lruSet(found, key, id, MAX_FOUND);
      return id;
    },
    () => null,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SEARCH_LIMIT_MS);
  });
  return Promise.race([search, limit]).finally(() => clearTimeout(timer));
}
