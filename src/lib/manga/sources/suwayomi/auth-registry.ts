const authByBase = new Map<string, string>();
const baseBySourceId = new Map<string, string>();
const knownBases = new Set<string>();

function clean(base: string): string {
  return base.replace(/\/+$/, "");
}

export function registerSuwayomiAuth(base: string, authHeader?: string): void {
  const key = clean(base);
  if (!key) return;
  knownBases.add(key);
  if (authHeader) authByBase.set(key, authHeader);
}

export function clearSuwayomiAuth(base: string): void {
  authByBase.delete(clean(base));
}

/** Drops all that is known about the server at an address. */
export function forgetSuwayomiServer(base: string): void {
  const key = clean(base);
  authByBase.delete(key);
  knownBases.delete(key);
  for (const [id, address] of baseBySourceId) if (address === key) baseBySourceId.delete(id);
}

export function registerSuwayomiSourceBase(sourceId: string, base: string): void {
  const key = clean(base);
  if (!sourceId || !key) return;
  baseBySourceId.set(sourceId, key);
}

export function suwayomiBaseForSource(sourceId: string): string | undefined {
  return baseBySourceId.get(sourceId);
}

export function soleSuwayomiBase(): string | undefined {
  return knownBases.size === 1 ? [...knownBases][0] : undefined;
}

/** The address of the server that a URL belongs to: of one below another it is the lower one. */
export function suwayomiBaseOf(url: string): string {
  let best = "";
  for (const base of knownBases) {
    if ((url.startsWith(base + "/") || url === base) && base.length > best.length) best = base;
  }
  return best;
}

export function suwayomiAuthFor(url: string): string | undefined {
  if (!url || authByBase.size === 0) return undefined;
  return authByBase.get(suwayomiBaseOf(url));
}

export function isSuwayomiServerUrl(url: string): boolean {
  return suwayomiBaseOf(url) !== "";
}
