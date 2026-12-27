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
  return (a.manifest.resources ?? []).length > 0;
}

/** Whether an addon is asked for streams, or may be once its manifest can be read. */
function mayStream(a: Addon): boolean {
  if (isStatusOnlyAddon(a) || isStremioLocalAddon(a) || isRetiredTorboxAddon(a)) return false;
  return !hasAnyResources(a) || declaresStream(a);
}

type Known = {
  /** Every list was read and nothing in them, switched off or not, brings streams. */
  noStreamAddon: boolean;
  /** The account gave no list, or an addon no manifest: there may be more than Harbor could ask. */
  unreadAddons: boolean;
};

const NOTHING_KNOWN: Known = { noStreamAddon: false, unreadAddons: false };

async function resolveManifests(addons: Addon[]): Promise<Addon[]> {
  return Promise.all(
    addons.map(async (a) => {
      if (hasAnyResources(a)) return a;
      const manifest = await fetchManifestAt(a.transportUrl).catch(() => null);
      return manifest ? { ...a, manifest } : a;
    }),
  );
}

export function useAddons(
  authKey: string | null,
  settings: Settings,
): {
  addons: Addon[] | null;
} & Known {
  const [addons, setAddons] = useState<Addon[] | null>(null);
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
      const resolved = await resolveManifests(merged);
      if (cancelled) return;
      const read = new Map(resolved.map((a) => [a.transportUrl, a]));
      const anyMayStream = [...(answer ?? []), ...allInstalled]
        .map((a) => (hasAnyResources(a) ? a : (read.get(a.transportUrl) ?? a)))
        .some(mayStream);
      const unreadAddons =
        !answer ||
        allInstalled.length < loadInstalled().length ||
        resolved.some((a) => !hasAnyResources(a) && mayStream(a));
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
      setKnown({ owner, noStreamAddon, unreadAddons });
      setAddons(list);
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

  // What is known of one account or profile is not said of the next.
  const { noStreamAddon, unreadAddons } = known.owner === owner ? known : NOTHING_KNOWN;
  return { addons, noStreamAddon, unreadAddons };
}
