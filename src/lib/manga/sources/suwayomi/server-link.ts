import { addMangaSource, listMangaSources, type MangaSource } from "@/lib/manga/sources";
import { addressLogin, credentialFreeBase, normalizeSuwayomiBase } from "./base-url";

export const SUWAYOMI_SERVERS_KEY = "harbor.manga.suwayomi.servers.v1";
const ACTIVE_KEY = "harbor.manga.suwayomi.active.v1";

type Login = { username: string; password: string };

export type LinkableServer = { name: string; baseUrl: string; auth?: Login };

/** A user name counts without the spaces around it; without a name and a password there is no login. */
export function trimLogin(auth?: Login): Login | undefined {
  const username = auth?.username.trim() ?? "";
  const password = auth?.password ?? "";
  return username || password ? { username, password } : undefined;
}

/** A login typed into the address counts as the server's login, so it can be changed and removed. */
export function splitLogin(baseUrl: string, auth?: Login): { baseUrl: string; auth?: Login } {
  const clean = normalizeSuwayomiBase(baseUrl) ?? baseUrl.trim().replace(/\/+$/, "");
  return { baseUrl: credentialFreeBase(clean), auth: trimLogin(auth) ?? addressLogin(clean) };
}

export function serverSourceUrl(server: LinkableServer): string {
  const base = normalizeSuwayomiBase(server.baseUrl) ?? server.baseUrl.trim().replace(/\/+$/, "");
  const creds = server.auth;
  if (!creds || (!creds.username && !creds.password)) return base;
  try {
    const u = new URL(base);
    u.username = encodeURIComponent(creds.username);
    u.password = encodeURIComponent(creds.password ?? "");
    return u.toString().replace(/\/+$/, "");
  } catch {
    return base;
  }
}

export function sourceMatchesServer(sourceBaseUrl: string, serverBaseUrl: string): boolean {
  const a = normalizeSuwayomiBase(sourceBaseUrl);
  const b = normalizeSuwayomiBase(serverBaseUrl);
  if (!a || !b) return false;
  return credentialFreeBase(a) === credentialFreeBase(b);
}

export function linkServerSource(server: LinkableServer): MangaSource | null {
  return addMangaSource(server.name, serverSourceUrl(server), "suwayomi");
}

/** The id of the server in use: the one chosen, else the first. */
export function serverInUse(servers: readonly { id: string }[]): string {
  try {
    const chosen = localStorage.getItem(ACTIVE_KEY);
    if (chosen && servers.some((s) => s.id === chosen)) return chosen;
  } catch {
    /* noop */
  }
  return servers[0]?.id ?? "";
}

export function chooseServer(id: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    /* noop */
  }
}

export function storedServers(): (LinkableServer & { id: string })[] {
  try {
    const raw = localStorage.getItem(SUWAYOMI_SERVERS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((s) => s && typeof s.id === "string" && typeof s.baseUrl === "string")
      .map((s) => ({
        id: s.id,
        name: String(s.name ?? s.baseUrl),
        ...splitLogin(
          s.baseUrl,
          s.auth && typeof s.auth.username === "string"
            ? { username: s.auth.username, password: String(s.auth.password ?? "") }
            : undefined,
        ),
      }));
  } catch {
    return [];
  }
}

export function reconcileSuwayomiServers(): void {
  const servers = storedServers();
  if (servers.length === 0) return;
  const linked = new Set(
    listMangaSources()
      .filter((s) => s.kind === "suwayomi")
      .map((s) => s.baseUrl),
  );
  const settled = new Set<string>();
  const used = serverInUse(servers);
  const inUse = servers.filter((s) => s.id === used && s.auth);
  // Servers that share an address share its source: a login comes first, that of the one in use before others.
  for (const server of [...inUse, ...servers.filter((s) => s.auth), ...servers]) {
    const address = credentialFreeBase(server.baseUrl);
    if (settled.has(address)) continue;
    settled.add(address);
    const same = servers.filter((s) => sourceMatchesServer(s.baseUrl, server.baseUrl));
    const rightful = inUse.includes(server) ? inUse : same;
    // A source with a login that none of them has is one that a removed server left.
    if (!rightful.some((s) => linked.has(serverSourceUrl(s)))) linkServerSource(server);
  }
}
