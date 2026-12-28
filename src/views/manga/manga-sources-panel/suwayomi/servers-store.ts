import { setItemWithRecovery } from "@/lib/storage-recovery";
import {
  activeMangaSourceId,
  listMangaSources,
  removeMangaSource,
  setActiveMangaSource,
  type MangaSource,
} from "@/lib/manga/sources";
import { forgetServerPageHeaders } from "@/lib/manga/plugins/adapter";
import {
  clearSuwayomiAuth,
  forgetSuwayomiServer,
  suwayomiAuthFor,
  suwayomiBaseOf,
} from "@/lib/manga/sources/suwayomi/auth-registry";
import { credentialFreeBase, normalizeSuwayomiBase } from "@/lib/manga/sources/suwayomi/base-url";
import {
  SUWAYOMI_SERVERS_KEY,
  chooseServer,
  linkServerSource,
  serverInUse,
  sourceMatchesServer,
  splitLogin,
  storedServers,
} from "@/lib/manga/sources/suwayomi/server-link";
import { notifySuwayomiSourcesChanged } from "@/lib/manga/sources/suwayomi/source-events";
import { configServer } from "@/lib/manga/sources/suwayomi/transport";
import type { SuwayomiAuth, SuwayomiServer } from "./types";

const SERVERS_KEY = SUWAYOMI_SERVERS_KEY;

const listeners = new Set<() => void>();

export function subscribeServers(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notify(): void {
  for (const l of listeners) l();
}

const isAddress = (baseUrl: string) => normalizeSuwayomiBase(baseUrl) !== null;

/** The id for an address. A server that moved keeps its id, so another one can have the first choice. */
function serverId(address: string, list: SuwayomiServer[]): string {
  const id = `suwa-${address.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`.slice(0, 80);
  const ids = [id, ...list.map((_, i) => `${id}-${i + 2}`)];
  const holder = (wanted: string) => list.find((s) => s.id === wanted);
  return ids.find((i) => holder(i)?.baseUrl === address) ?? ids.find((i) => !holder(i))!;
}

export function listServers(): SuwayomiServer[] {
  return storedServers();
}

function write(list: SuwayomiServer[]): boolean {
  try {
    return setItemWithRecovery(SERVERS_KEY, JSON.stringify(list));
  } catch {
    return false;
  }
}

function serversAt(address: string): SuwayomiServer[] {
  return listServers().filter((s) => credentialFreeBase(s.baseUrl) === address);
}

/** Leaves an address the source and login of one server: with a login if any has one, the one in use first. */
export function settleAddress(address: string): MangaSource | null {
  const before = suwayomiAuthFor(address);
  const saved = serversAt(address);
  const here = [...saved.filter((s) => s.id === activeServerId()), ...saved];
  const keeper = here.find((s) => s.auth) ?? here[0];
  const src = keeper ? linkServerSource(keeper) : null;
  if (src || !keeper) {
    for (const s of listMangaSources()) {
      if (s.kind !== "suwayomi" || s.id === src?.id) continue;
      if (sourceMatchesServer(s.baseUrl, address)) removeMangaSource(s.id);
    }
  }
  // Listing the sources reads their logins again, so this comes after them.
  if (keeper) {
    clearSuwayomiAuth(address);
    configServer(keeper);
  } else forgetSuwayomiServer(address);
  if (suwayomiAuthFor(address) !== before) {
    const isItsPage = (url: string) =>
      url.startsWith(`${address}/`) && suwayomiBaseOf(url).length <= address.length;
    if (before) forgetServerPageHeaders(isItsPage, before);
    notifySuwayomiSourcesChanged(address);
  }
  return src;
}

export function getServer(id: string): SuwayomiServer | undefined {
  return listServers().find((s) => s.id === id);
}

export function addServer(
  name: string,
  baseUrl: string,
  auth?: SuwayomiAuth,
): SuwayomiServer | null {
  if (!isAddress(baseUrl)) return null;
  const typed = splitLogin(baseUrl, auth);
  const list = listServers();
  const id = serverId(typed.baseUrl, list);
  const server: SuwayomiServer = {
    id,
    name: name.trim() || new URL(typed.baseUrl).host,
    ...typed,
  };
  if (!write([...list.filter((s) => s.id !== id), server])) return null;
  chooseServer(id);
  const src = settleAddress(server.baseUrl);
  if (src) setActiveMangaSource(src.id);
  notify();
  return server;
}

export function updateServer(
  id: string,
  patch: { name?: string; baseUrl?: string; auth?: SuwayomiAuth | null },
): SuwayomiServer | null {
  const list = listServers();
  const current = list.find((s) => s.id === id);
  if (!current) return null;
  if (patch.baseUrl != null && !isAddress(patch.baseUrl)) return null;
  const typed = splitLogin(patch.baseUrl ?? current.baseUrl, patch.auth ?? undefined);
  const next: SuwayomiServer = {
    id: current.id,
    name: (patch.name ?? current.name).trim() || new URL(typed.baseUrl).host,
    baseUrl: typed.baseUrl,
    auth: typed.auth ?? (patch.auth === undefined ? current.auth : undefined),
  };
  if (!write(list.map((s) => (s.id === id ? next : s)))) return null;
  const activeSrc = activeMangaSourceId();
  const stale = listMangaSources().filter(
    (s) => s.kind === "suwayomi" && sourceMatchesServer(s.baseUrl, current.baseUrl),
  );
  const src = settleAddress(next.baseUrl);
  if (current.baseUrl !== next.baseUrl) settleAddress(current.baseUrl);
  if (src && stale.some((s) => s.id === activeSrc)) setActiveMangaSource(src.id);
  notify();
  return next;
}

export function removeServer(id: string): boolean {
  const target = getServer(id);
  const used = activeServerId();
  const remaining = listServers().filter((s) => s.id !== id);
  if (!write(remaining)) return false;
  if (target) settleAddress(target.baseUrl);
  if (used === id) setActiveServer(remaining[0]?.id ?? "");
  else notify();
  return true;
}

export function activeServerId(): string {
  return serverInUse(listServers());
}

export function activeServer(): SuwayomiServer | undefined {
  return getServer(activeServerId());
}

export function setActiveServer(id: string): void {
  chooseServer(id);
  const chosen = getServer(id);
  if (chosen && serversAt(chosen.baseUrl).length > 1) settleAddress(chosen.baseUrl);
  notify();
}
