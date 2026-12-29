import { PROFILES_KEY } from "@/lib/profile-roster";
import { downloadText } from "@/lib/download-text";
import { buildSyncBackup, type SyncBackup } from "@/lib/profile-sync/backup-payload";
import { loadBgImage, saveBgImage } from "@/lib/theme-storage";
import { readAllProfilesIdentity } from "@/lib/profiles";
import { activeProfileId } from "@/lib/active-profile-id";
import {
  flushSecrets,
  getAllSecrets,
  isSecretKey,
  secretKeyForProfile,
  setSecret,
} from "@/lib/secret-store";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { flushDurableStore } from "@/lib/durable-store";
import { isSettingsSecretsKey, migrateBlobSecrets } from "@/lib/settings/profile-store";
import { URL_SECRET_PLACEHOLDER, hasUrlSecrets as urlHasSecrets } from "@/lib/iptv/url-credentials";
import { localLibraryReady, readLocalLibrary, restoreLocalLibrary } from "@/lib/local-library";
import {
  collectionImageRefs,
  readCollectionImages,
  releaseCollectionImage,
  restoreCollectionImages,
} from "@/lib/collection-images";
import { eBookCoverRefs, readEBookCovers, restoreEBookCovers } from "@/lib/ebook/covers";

declare const __APP_VERSION__: string;

const FORMAT = "harbor-backup";
const VERSION = 1;

export type BackupSectionKey =
  | "theme"
  | "homeLayout"
  | "settings"
  | "addons"
  | "profiles"
  | "sessions"
  | "watchlist"
  | "watchProgress"
  | "searchHistory"
  | "playerLayouts"
  | "feedDiscover"
  | "iptv"
  | "iptvCredentials"
  | "manga"
  | "miscState"
  | "other";

type BackupSection = {
  key: BackupSectionKey;
  /** English source strings; the UI passes them through t() for translation. */
  label: string;
  description: string;
  /** Flags the section in the UI (e.g. it contains login credentials). */
  warning?: boolean;
  patterns: string[];
};

/** How localStorage and secret keys map to user-facing export sections; the longest matching pattern wins. */
export const BACKUP_SECTIONS: readonly BackupSection[] = [
  {
    key: "theme",
    label: "Theme & backgrounds",
    description: "Your chosen theme, custom themes, uploaded fonts, and the background image.",
    patterns: [
      "harbor.theme",
      "harbor.custom-themes.v1",
      "harbor.theme-uploads.v1",
      "harbor.theme-client-id",
      "harbor.theme-unseen.v1",
    ],
  },
  {
    key: "homeLayout",
    label: "Home layout",
    description: "Home and detail view layout, page rows, pinned catalogs, and scroll memory.",
    patterns: [
      "harbor.pageRows.",
      "harbor.pagecollrows.v1",
      "harbor.pinnedcatalogs.v1",
      "harbor.discover.libImported",
      "harbor.detailLayout",
      "harbor.library.tab",
      "harbor.scroll.v1",
    ],
  },
  {
    key: "settings",
    label: "Settings",
    description: "App settings and preferences, including parental controls.",
    patterns: ["harbor.settings", "harbor.settingsNew.v1", "harbor.parental"],
  },
  {
    key: "addons",
    label: "Addons",
    description: "Your installed addons, their order, and which ones are disabled.",
    patterns: [
      "harbor.installed-addons",
      "harbor.addons.",
      "harbor.addonOrder",
      "harbor.addonOrderBackups",
      "harbor.sa.v1.",
    ],
  },
  {
    key: "profiles",
    label: "Profiles",
    description: "Your profiles, the active profile, and the profile picker.",
    patterns: [PROFILES_KEY, "harbor.profile.lastSelectAt", "harbor.pickerShown"],
  },
  {
    key: "sessions",
    label: "Service sign-ins",
    description: "Your saved Trakt, Simkl, MAL, AniList, Letterboxd and manga server logins.",
    warning: true,
    patterns: [
      "harbor.trakt.session.v1",
      "harbor.simkl.session.v1",
      "harbor.mal.session.v1",
      "harbor.anilist.session.v1",
      "harbor.letterboxd.session.v1",
      "harbor.manga.suwayomi.servers.v1",
      // The name of an older server is its address, which can have a login in it.
      "harbor.manga.suwayomi.active.v1",
    ],
  },
  {
    key: "watchlist",
    label: "Watchlist & favorites",
    description: "Your watchlist, local library, custom lists, collections, and favorites.",
    patterns: [
      "harbor.watchlist.",
      "harbor.localwatchlist.",
      "harbor.localcw.",
      "harbor.favorites.",
      "harbor.charfavorites.",
      "harbor.library.local.v1",
      "harbor.library.local.removed.v1",
      "harbor.customlists",
      "harbor.collections",
    ],
  },
  {
    key: "watchProgress",
    label: "Watch progress & history",
    description: "Resume positions, watched flags, playback history, and manual watch marks.",
    patterns: [
      "harbor.resume",
      "harbor.watchedFlag.v1",
      "harbor.watchedby.v1",
      "harbor.watchevents.v1",
      "harbor.moviewatched.v1",
      "harbor.manualwatched",
      "harbor.manualunwatched",
      "harbor.hiddenepisodes.v1",
      "harbor.lastseason.v1",
      "harbor.playback-history.v1",
    ],
  },
  {
    key: "searchHistory",
    label: "Search history",
    description: "Your recent search queries.",
    patterns: ["harbor.search.recent"],
  },
  {
    key: "playerLayouts",
    label: "Player layouts & prefs",
    description: "Player UI layout, volume, subtitle presets, and player preferences.",
    patterns: ["harbor.player.", "harbor.sub.presets.v1"],
  },
  {
    key: "iptv",
    label: "Live TV",
    description: "M3U URLs, favorites, the EPG guide style, and stats.",
    patterns: ["harbor.iptv.", "harbor.guide.style"],
  },
  {
    key: "iptvCredentials",
    label: "Xtream credentials",
    description: "Usernames and passwords for Xtream playlists.",
    warning: true,
    patterns: ["harbor.iptv.credentials.v1"],
  },
  {
    key: "feedDiscover",
    label: "Feed & Discover",
    description: "Feed preferences and Discover row state.",
    patterns: ["harbor.feed", "harbor.discover."],
  },
  {
    key: "manga",
    label: "Manga",
    description: "Manga library, reading progress, favorites, bookmarks, and reader prefs.",
    patterns: ["harbor.manga.", "harbor.mangaread.", "harbor.mangafav.", "harbor.mangabookmarks."],
  },
  {
    key: "miscState",
    label: "Onboarding & interface state",
    description:
      "Onboarding flags, dismissed tips, reminders, the discovery queue, and watch party name.",
    patterns: [
      "harbor.onboarding",
      "harbor.hero-muted.v1",
      "harbor.hero-known-audio.v1",
      "harbor.surprise.recent.v1",
      "harbor.voyage.v1",
      "harbor.reminders.",
      "harbor.auto-download.v1",
      "harbor.queue.",
      "harbor.custom-hover.v1",
      "harbor.awardpacks.v1",
      "harbor.cw.dismissed",
      "harbor.advisory.ignored",
      "harbor.calendar.filtersOpen",
      "harbor.multiview.",
      "harbor.memoryHud.open",
      "harbor.webhook.lastTick",
      "harbor.relayBannerDismissed",
      "harbor.presence.status",
      "harbor.kids.learn.v1",
      "harbor.curfew.",
      "harbor.avatar-synced.",
      "harbor.libraryNameRepair.v1.",
      "harbor.together.name",
      "harbor.together.followHostExit",
    ],
  },
  {
    key: "other",
    label: "Cached lookups & misc",
    description: "Recomputable caches like IMDb/TMDB ID maps and award data, plus small UI flags.",
    patterns: [],
  },
];

export const ALL_SECTION_KEYS: readonly BackupSectionKey[] = BACKUP_SECTIONS.map((s) => s.key);

export function isSectionKey(value: unknown): value is BackupSectionKey {
  return typeof value === "string" && (ALL_SECTION_KEYS as readonly string[]).includes(value);
}

/** The section a localStorage key belongs to; "other" is the catch-all. */
export function sectionOf(key: string): BackupSectionKey {
  let best: BackupSectionKey = "other";
  let bestLength = 0;
  for (const section of BACKUP_SECTIONS) {
    for (const p of section.patterns) {
      if (p.length > bestLength && key.startsWith(p)) {
        best = section.key;
        bestLength = p.length;
      }
    }
  }
  return best;
}

export function backupSectionLabel(key: BackupSectionKey): string {
  return BACKUP_SECTIONS.find((s) => s.key === key)?.label ?? "Cached lookups & misc";
}

export function backupSectionDescription(key: BackupSectionKey): string {
  return BACKUP_SECTIONS.find((s) => s.key === key)?.description ?? "";
}

export type Backup = {
  format: string;
  version: number;
  app: string;
  exportedAt: string;
  data: Record<string, string>;
  /** Which sections this backup contains. Absent on legacy files (= everything). */
  sections?: BackupSectionKey[];
  bgImages?: Record<string, string>;
  /** @deprecated legacy single-image field from before per-profile backgrounds; still read on restore */
  bgImage?: string | null;
  /** Uploaded collection covers, keyed by the reference the collection stores. */
  collectionImages?: Record<string, string>;
  /** Inline eBook covers (EPUB artwork), keyed by the reference the eBook lists store. */
  ebookCovers?: Record<string, string>;
  /**
   * A resolved snapshot of everything account sync owns, so the server side never
   * becomes the only copy of a household's customisation. That is the standing wound on
   * the :8799 community sync service and it must not repeat here with higher stakes.
   */
  sync?: SyncBackup;
};

function isPortable(key: string): boolean {
  if (!key.startsWith("harbor.")) return false;
  // Update enrollment and staged-install state belong to this installation.
  if (key.startsWith("harbor.update.")) return false;
  if (key === "harbor.auth" || key.startsWith("harbor.auth.")) return false;
  if (key === "harbor.together.clientId") return false;
  return true;
}

/** A whole address with a login in it. */
function isLoginUrl(text: string): boolean {
  // With a login in front it is an address whatever follows, otherwise a space makes it a text.
  const address = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#:]*:[^/?#]*@.+|\S+)$/i;
  return address.test(text) && (urlHasSecrets(text) || text.includes(URL_SECRET_PLACEHOLDER));
}

function withoutLoginUrls(value: unknown): unknown {
  if (typeof value === "string") return isLoginUrl(value) ? "" : value;
  if (Array.isArray(value)) return value.map(withoutLoginUrls);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isLoginUrl(key))
      .map(([key, inner]) => [key, withoutLoginUrls(inner)]),
  );
}

/** Changes a stored list or set; what cannot be read goes, as nobody knows what is in it. */
function rewrite(data: Record<string, string>, key: string, change: (value: unknown) => unknown) {
  if (data[key] == null) return;
  try {
    data[key] = JSON.stringify(change(JSON.parse(data[key])));
  } catch {
    delete data[key];
  }
}

/** Takes the logins of manga servers out of a file without the sign-ins. */
function leaveMangaLoginsOut(data: Record<string, string>): void {
  rewrite(data, "harbor.manga.sources.v1", (sources) =>
    (sources as object[]).filter(
      (source) => !Object.values(source).some((v) => typeof v === "string" && isLoginUrl(v)),
    ),
  );
  for (const [key, text] of Object.entries(data)) {
    if (sectionOf(key) !== "manga") continue;
    const address = /[a-z]+:\/\/.*/i.exec(key)?.[0] ?? "";
    if (isLoginUrl(text) || isLoginUrl(address)) delete data[key];
    else if (text.includes("://") && /^\s*[[{]/.test(text)) rewrite(data, key, withoutLoginUrls);
  }
}

export async function buildBackup(selected?: BackupSectionKey[]): Promise<Backup> {
  const sectionSet = selected && selected.length > 0 ? new Set<BackupSectionKey>(selected) : null;
  const data: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !isPortable(key)) continue;
    if (sectionSet && !sectionSet.has(sectionOf(key))) continue;
    const value = localStorage.getItem(key);
    if (value != null) data[key] = value;
  }
  for (const [key, value] of Object.entries(getAllSecrets())) {
    if (!isPortable(key)) continue;
    if (sectionSet && !sectionSet.has(sectionOf(key))) continue;
    if (data[key] == null) data[key] = value;
  }
  if (!sectionSet || sectionSet.has("watchlist")) {
    await localLibraryReady();
    data["harbor.library.local.v1"] = JSON.stringify(readLocalLibrary());
  }
  // Without the credentials section, playlists that need a login (Xtream or a redacted typed URL) are left out entirely.
  if (sectionSet?.has("iptv") && !sectionSet.has("iptvCredentials")) {
    const raw = data["harbor.iptv.playlists.v1"];
    if (raw != null) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const secretUrl = (v: unknown) =>
            typeof v === "string" && (urlHasSecrets(v) || v.includes(URL_SECRET_PLACEHOLDER));
          const needsLogin = (p: { kind?: string; url?: unknown; epgUrl?: unknown }) =>
            p?.kind === "xtream" || secretUrl(p?.url) || secretUrl(p?.epgUrl);
          const filtered = parsed.filter(
            (p: { kind?: string; url?: unknown; epgUrl?: unknown }) => !needsLogin(p),
          );
          if (filtered.length === 0) {
            delete data["harbor.iptv.playlists.v1"];
          } else {
            data["harbor.iptv.playlists.v1"] = JSON.stringify(filtered);
          }
        }
      } catch {
        /* leave malformed playlists data untouched */
      }
    }
  }
  if (sectionSet && !sectionSet.has("sessions")) leaveMangaLoginsOut(data);
  const includeBg = !sectionSet || sectionSet.has("theme");
  const bgImages: Record<string, string> = {};
  if (includeBg) {
    for (const { id } of readAllProfilesIdentity()) {
      const image = await loadBgImage(id);
      if (image) bgImages[id] = image;
    }
  }
  const collectionImages = await readCollectionImages(
    Object.entries(data)
      .filter(([key]) => key.startsWith("harbor.collections"))
      .flatMap(([, value]) => collectionImageRefs(value)),
  );
  const ebookCovers = await readEBookCovers(
    Object.entries(data)
      .filter(([key]) => key.startsWith("harbor.ebook."))
      .flatMap(([, value]) => eBookCoverRefs(value)),
  );
  return {
    format: FORMAT,
    version: VERSION,
    app: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev",
    exportedAt: new Date().toISOString(),
    data,
    sync: buildSyncBackup(),
    sections: sectionSet
      ? (ALL_SECTION_KEYS.filter((k) => sectionSet.has(k)) as BackupSectionKey[])
      : [...ALL_SECTION_KEYS],
    ...(Object.keys(bgImages).length > 0 ? { bgImages } : {}),
    ...(Object.keys(collectionImages).length > 0 ? { collectionImages } : {}),
    ...(Object.keys(ebookCovers).length > 0 ? { ebookCovers } : {}),
  };
}

export async function downloadBackup(selected?: BackupSectionKey[]): Promise<boolean> {
  const backup = await buildBackup(selected);
  const text = JSON.stringify(backup, null, 2);
  const stamp = new Date().toISOString().slice(0, 10);
  return downloadText(`harbor-backup-${stamp}.harbx`, text, ["harbx"], "Harbor backup");
}

export type BackupValidationError =
  | "That file is not valid JSON."
  | "Unrecognized file."
  | "This is not a Harbor backup file."
  | "This backup has no data in it."
  | "This backup contained nothing restorable.";

export type ParsedBackup =
  | { ok: true; backup: Backup }
  | { ok: false; error: BackupValidationError };

export function parseBackup(text: string): ParsedBackup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!json || typeof json !== "object") {
    return { ok: false, error: "Unrecognized file." };
  }
  const b = json as Partial<Backup>;
  if (b.format !== FORMAT) {
    return { ok: false, error: "This is not a Harbor backup file." };
  }
  if (!b.data || typeof b.data !== "object") {
    return { ok: false, error: "This backup has no data in it." };
  }
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.data)) {
    if (typeof v === "string" && isPortable(k)) data[k] = v;
  }
  if (Object.keys(data).length === 0) {
    return { ok: false, error: "This backup contained nothing restorable." };
  }
  const sections = Array.isArray(b.sections)
    ? (b.sections.filter(isSectionKey) as BackupSectionKey[])
    : undefined;
  const bgImages: Record<string, string> = {};
  if (b.bgImages && typeof b.bgImages === "object") {
    for (const [id, value] of Object.entries(b.bgImages)) {
      if (typeof value === "string") bgImages[id] = value;
    }
  }
  const collectionImages: Record<string, string> = {};
  if (b.collectionImages && typeof b.collectionImages === "object") {
    for (const [ref, value] of Object.entries(b.collectionImages)) {
      if (typeof value === "string") collectionImages[ref] = value;
    }
  }
  const ebookCovers: Record<string, string> = {};
  if (b.ebookCovers && typeof b.ebookCovers === "object") {
    for (const [ref, value] of Object.entries(b.ebookCovers)) {
      if (typeof value === "string") ebookCovers[ref] = value;
    }
  }
  return {
    ok: true,
    backup: {
      format: FORMAT,
      version: typeof b.version === "number" ? b.version : VERSION,
      app: typeof b.app === "string" ? b.app : "unknown",
      exportedAt: typeof b.exportedAt === "string" ? b.exportedAt : "",
      data,
      ...(sections && sections.length > 0 ? { sections } : {}),
      ...(Object.keys(bgImages).length > 0 ? { bgImages } : {}),
      ...(typeof b.bgImage === "string" || b.bgImage === null ? { bgImage: b.bgImage } : {}),
      ...(Object.keys(collectionImages).length > 0 ? { collectionImages } : {}),
      ...(Object.keys(ebookCovers).length > 0 ? { ebookCovers } : {}),
    },
  };
}

export function backupKeyCount(backup: Backup): number {
  return Object.keys(backup.data).length;
}

/**
 * Sections this backup actually restores. Legacy files without a sections
 * field restore everything, which keeps old backups working unchanged.
 */
export function backupSections(backup: Backup): BackupSectionKey[] {
  return backup.sections && backup.sections.length > 0 ? backup.sections : [...ALL_SECTION_KEYS];
}

/**
 * Final-segment shape of a stored profile id: the fallback "default", or a
 * generated id like "p_mqxx2agk_ez1zro" (see createProfile in profiles.tsx).
 */
const PROFILE_ID_RE = /^(?:default|p_[a-z0-9]+_[a-z0-9]+)$/;
const PROFILES_STATE_KEY = PROFILES_KEY;

function profileSuffixOf(key: string): string | null {
  const dot = key.lastIndexOf(".");
  if (dot < 0) return null;
  const id = key.slice(dot + 1);
  return PROFILE_ID_RE.test(id) ? id : null;
}

/**
 * Rewrites per-profile entries so a backup taken elsewhere lands where this
 * build reads it. Most domains are read back with the active profile id
 * appended, so foreign ids are swapped for it; when several source profiles
 * collapse onto one target key, the entry with more data wins instead of
 * whichever came last in key order.
 * Legacy watchlists used a bare global key, while current builds store them
 * per profile. A scoped restore maps either shape onto the active profile;
 * full backups retain their original profile layout.
 */
const BARE_BASES = new Set(["harbor.watchlist.v1", "harbor.watchlist.aggregate.v1"]);

function retargetProfileKeys(data: Record<string, string>): Record<string, string> {
  const target = activeProfileId();
  const profilesIncluded = data[PROFILES_STATE_KEY] != null;
  const out: Record<string, string> = {};
  const setMerged = (key: string, value: string) => {
    const prev = out[key];
    out[key] = prev != null && prev.length >= value.length ? prev : value;
  };
  for (const [key, value] of Object.entries(data)) {
    const from = profileSuffixOf(key);
    if (!from) {
      if (!profilesIncluded && BARE_BASES.has(key)) {
        setMerged(`${key}.${target}`, value);
      } else {
        out[key] = value;
      }
      continue;
    }
    const base = key.slice(0, key.length - from.length - 1);
    if (profilesIncluded) {
      out[key] = value;
      continue;
    }
    setMerged(`${base}.${target}`, value);
  }
  return out;
}

export async function applyBackup(backup: Backup): Promise<void> {
  const data = retargetProfileKeys(backup.data);
  const localLibrary = data["harbor.library.local.v1"];
  if (localLibrary != null) {
    restoreLocalLibrary(localLibrary);
    delete data["harbor.library.local.v1"];
  }

  // Whole-domain wiping is reserved for legacy full backups (no sections
  // field): there, "restore everything" must also clear items the source
  // install had deleted. Sectioned files replace only the exact entries they
  // carry and never touch anything else, matching the restore dialog's promise.
  let wipeSections: Set<BackupSectionKey> | null = null;
  const wipedImageRefs: string[] = [];
  if (backup.sections == null || backup.sections.length === 0) {
    const filled = new Set<BackupSectionKey>();
    for (const key of Object.keys(backup.data)) {
      if (!isPortable(key)) continue;
      filled.add(sectionOf(key));
    }
    wipeSections = new Set<BackupSectionKey>(
      [...ALL_SECTION_KEYS].filter((key) => filled.has(key)),
    );
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !isPortable(key)) continue;
      if (!wipeSections.has(sectionOf(key))) continue;
      stale.push(key);
    }
    for (const key of stale) {
      if (key.startsWith("harbor.collections")) {
        wipedImageRefs.push(...collectionImageRefs(localStorage.getItem(key)));
      }
      localStorage.removeItem(key);
    }
    for (const key of Object.keys(getAllSecrets())) {
      if (!isPortable(key)) continue;
      if (!wipeSections.has(sectionOf(key))) continue;
      if (data[key] == null) setSecret(key, null);
    }
  }
  // Restore localStorage-backed entries first so a restored profiles list can
  // change which profile the sign-ins land on. Small personal keys are written
  // before bulky recomputable caches so a full storage degrades by dropping
  // caches instead of user data; recovery prunes quotas and retries.
  const entries = Object.entries(data)
    .filter(([k]) => isPortable(k) && !isSecretKey(k))
    .sort(([, a], [, b]) => a.length - b.length);
  for (const [k, v] of entries) {
    try {
      if (!setItemWithRecovery(k, v)) {
        console.warn(`[backup] storage refused "${k}" during restore`);
      }
    } catch (e) {
      console.warn(`[backup] failed to restore "${k}"`, e);
    }
  }
  // Sign-ins are stored per profile; place them on the profile that is active
  // after this restore so they come back regardless of where the backup was made.
  const targetProfile = activeProfileId();
  for (const [k, v] of Object.entries(backup.data)) {
    if (!isPortable(k) || !isSecretKey(k) || isSettingsSecretsKey(k)) continue;
    try {
      setSecret(secretKeyForProfile(k, targetProfile), v);
    } catch {
      /* keep restoring the rest even if one entry is rejected */
    }
  }
  // Settings secrets follow their blob's scope, so they take the same retargeted keys as the blobs.
  for (const [k, v] of Object.entries(data)) {
    if (isPortable(k) && isSettingsSecretsKey(k)) setSecret(k, v);
  }
  for (const k of Object.keys(data)) migrateBlobSecrets(k, true);
  const restoresTheme =
    backup.sections == null || backup.sections.length === 0 || backup.sections.includes("theme");
  if (restoresTheme) {
    if (backup.bgImages) {
      for (const [id, image] of Object.entries(backup.bgImages)) {
        try {
          await saveBgImage(image, id);
        } catch {
          /* background restore is best-effort */
        }
      }
    } else if (backup.bgImage !== undefined) {
      try {
        await saveBgImage(backup.bgImage);
      } catch {
        /* background restore is best-effort */
      }
    }
  }
  if (backup.collectionImages) {
    await restoreCollectionImages(backup.collectionImages).catch(() => {});
  }
  if (backup.ebookCovers) {
    await restoreEBookCovers(backup.ebookCovers).catch(() => {});
  }
  for (const ref of wipedImageRefs) releaseCollectionImage(ref);
  await flushSecrets();
  await flushDurableStore();
}
