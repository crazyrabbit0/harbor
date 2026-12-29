import { addonResources } from "@/lib/addon-resources";
import { useEffect, useState } from "react";
import {
  fetchInstalledAddons,
  fetchManifestAt,
  filterEnabled,
  loadInstalled,
} from "@/lib/addon-store";
import { askUserAddons, withDebridKeys, type Addon } from "@/lib/addons";
import { applyOrderToItems, loadDisplayOrder } from "@/lib/addons-store/reorder";
import type { useSettings } from "@/lib/settings";
import {
  isRetiredTorboxAddon,
  isStatusOnlyAddon,
  isStremioLocalAddon,
} from "@/lib/streams/addon-detect";
import { declaresStream } from "@/lib/streams/addon-priority";
import {
  installedStreamPluginsSync,
  loadStreamPlugins,
  pluginAddons,
  pluginListKey,
  setStreamPluginConfig,
  subscribeStreamPluginList,
} from "@/lib/streams/plugins";

type Settings = ReturnType<typeof useSettings>["settings"];

const loadPluginAutoCheck = () => import("@/lib/plugins/auto-check");

function hasAnyResources(a: Addon): boolean {
  return addonResources(a.manifest).length > 0;
}

/** Addons that are never asked for streams, whatever they offer. */
function neverAsked(a: Addon): boolean {
  return isStatusOnlyAddon(a) || isStremioLocalAddon(a) || isRetiredTorboxAddon(a);
}

type Known = {
  addons: Addon[] | null;
  /** Every list was read and nothing in them, switched off or not, brings streams. */
  noStreamAddon: boolean;
  /** The account gave no list, or an addon no manifest: there may be more than Harbor could ask. */
  unreadAddons: boolean;
};

const NOTHING_KNOWN: Known = { addons: null, noStreamAddon: false, unreadAddons: false };

/** The addons with their manifests and those among them, by address, whose manifest is known. */
async function resolveManifests(addons: Addon[]) {
  const read = new Map<string, Addon>();
  const resolved = await Promise.all(
    addons.map(async (a) => {
      const manifest = hasAnyResources(a)
        ? a.manifest
        : await fetchManifestAt(a.transportUrl).catch(() => null);
      if (!manifest) return a;
      const known = { ...a, manifest };
      read.set(a.transportUrl, known);
      return known;
    }),
  );
  return { resolved, read };
}

export function useAddons(authKey: string | null, settings: Settings): Known {
  const [pluginTick, setPluginTick] = useState(0);
  const [profileTick, setProfileTick] = useState(0);
  const owner = `${authKey ?? ""}|${profileTick}`;
  const [known, setKnown] = useState({ owner: "", ...NOTHING_KNOWN });
  useEffect(() => {
    const onProfile = () => setProfileTick((n) => n + 1);
    window.addEventListener("harbor:active-profile-changed", onProfile);
    return () => window.removeEventListener("harbor:active-profile-changed", onProfile);
  }, []);
  useEffect(() => {
    let last = pluginListKey();
    return subscribeStreamPluginList(() => {
      const next = pluginListKey();
      if (next === last) return;
      last = next;
      setPluginTick((n) => n + 1);
    });
  }, []);
  useEffect(() => {
    let cancelled = false;
    const debridKeys = {
      rdKey: settings.rdKey,
      tbKey: settings.tbKey,
      adKey: settings.adKey,
      pmKey: settings.pmKey,
      dlKey: settings.dlKey,
    };
    (async () => {
      const answer = authKey ? await askUserAddons(authKey).catch(() => null) : [];
      const stremioAddons = filterEnabled(answer ?? []);
      const allInstalled = await fetchInstalledAddons().catch(() => []);
      const installed = filterEnabled(allInstalled);
      if (cancelled) return;
      const merged: Addon[] = [];
      const idxByUrl = new Map<string, number>();
      for (const a of [...stremioAddons, ...installed]) {
        const existingIdx = idxByUrl.get(a.transportUrl);
        if (existingIdx === undefined) {
          idxByUrl.set(a.transportUrl, merged.length);
          merged.push(a);
          continue;
        }
        if (!hasAnyResources(merged[existingIdx]) && hasAnyResources(a)) {
          merged[existingIdx] = a;
        }
      }
      const { resolved, read } = await resolveManifests(merged);
      if (cancelled) return;
      const anyMayStream = [...(answer ?? []), ...allInstalled].some((a) => {
        const known = hasAnyResources(a) ? a : read.get(a.transportUrl);
        return !neverAsked(a) && (!known || declaresStream(known));
      });
      const unreadAddons =
        !answer ||
        allInstalled.length < loadInstalled().length ||
        resolved.some((a) => !read.has(a.transportUrl) && !neverAsked(a));
      merged.length = 0;
      merged.push(...resolved);
      const savedOrder = loadDisplayOrder();
      if (savedOrder.length > 0) {
        const ordered = applyOrderToItems(merged, savedOrder);
        merged.length = 0;
        merged.push(...ordered);
      }
      const userStreamCount = merged.filter(declaresStream).length;
      const list = withDebridKeys(merged, debridKeys);
      console.info(
        `[picker] authKey=${authKey ? "yes" : "no"} tbKey=${settings.tbKey ? "set" : "EMPTY"} stremioAddons=${stremioAddons.length} installed=${installed.length} merged=${merged.length} userStreamCount=${userStreamCount}`,
      );
      // The store is read even while the switch keeps the extensions back: an item that names the
      // plugin that listed it is still that plugin's to answer, and answering needs the installed
      // set. Reading it starts no runtime; only querying one does.
      await loadStreamPlugins();
      if (cancelled) return;
      setStreamPluginConfig({ tmdbKey: settings.tmdbKey });
      if (settings.pluginsEnabled) {
        // The switch holds back the extensions that have a page of their own. A plugin with no rows
        // of its own is asked either way: holding it back would leave it unreachable.
        list.push(
          ...pluginAddons({
            groupByRepo: settings.pluginsGroupByRepo,
            includeExtensions: settings.pluginsOutsideTab,
          }),
        );
        void loadPluginAutoCheck().then((m) =>
          m.schedulePluginAutoCheck(settings.pluginsAutoCheck),
        );
      }
      console.info(
        `[picker] final addon list (${list.length}): ${list.map((a) => a.manifest.name).join(", ")}`,
      );
      const noStreamAddon =
        !unreadAddons && !anyMayStream && installedStreamPluginsSync().length === 0;
      setKnown({ owner, addons: list, noStreamAddon, unreadAddons });
    })();
    return () => {
      cancelled = true;
    };
  }, [
    authKey,
    owner,
    settings.rdKey,
    settings.tbKey,
    settings.adKey,
    settings.pmKey,
    settings.dlKey,
    settings.tmdbKey,
    settings.pluginsEnabled,
    settings.pluginsOutsideTab,
    settings.pluginsGroupByRepo,
    pluginTick,
  ]);

  // What is known of one account or profile is not said of the next, nor are their addons asked.
  const { addons, noStreamAddon, unreadAddons } = known.owner === owner ? known : NOTHING_KNOWN;
  return { addons, noStreamAddon, unreadAddons };
}
