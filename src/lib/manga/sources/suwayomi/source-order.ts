/**
 * Persisted per-server ordering of Suwayomi sources in the All-Extensions view.
 *
 * Stored as an ordered list of source ids per server base URL. A source that has
 * been given an explicit position keeps it across refreshes; sources not in the
 * list keep their natural (alphabetical) position. Stores an in-memory revision
 * plus a subscription set so the browse view can re-sort live when the user
 * reorders (mirrors the lang-filter module's shape).
 */

import { credentialFreeBase } from "./base-url";

const STORAGE_KEY = "harbor.manga.suwayomi-source-order.v1";

let revision = 0;
const listeners = new Set<() => void>();

export function suwayomiSourceOrderRevision(): number {
  return revision;
}

/** The orders by address. One kept under another spelling, which can have a login in it, is moved. */
function readOrders(): Map<string, unknown[]> {
  const raw = localStorage.getItem(STORAGE_KEY);
  const parsed: unknown = raw ? JSON.parse(raw) : null;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
  const kept = Object.entries(parsed).filter((e): e is [string, unknown[]] => Array.isArray(e[1]));
  const other = kept.filter(([key]) => credentialFreeBase(key) !== key);
  const orders = new Map(kept.filter((entry) => !other.includes(entry)));
  for (const [key, order] of other) {
    const address = credentialFreeBase(key);
    if (!orders.has(address)) orders.set(address, order);
  }
  if (other.length > 0) writeOrders(orders);
  return orders;
}

function writeOrders(orders: Map<string, unknown[]>): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(orders)));
}

export function loadSuwayomiSourceOrder(baseUrl: string): string[] {
  try {
    const list = readOrders().get(credentialFreeBase(baseUrl)) ?? [];
    return list.filter((v): v is string => typeof v === "string" && v.trim() !== "");
  } catch {
    return [];
  }
}

export function saveSuwayomiSourceOrder(baseUrl: string, order: string[]): void {
  baseUrl = credentialFreeBase(baseUrl);
  const sanitized = [
    ...new Set(order.filter((v): v is string => typeof v === "string" && v.trim() !== "")),
  ];
  try {
    const orders = readOrders();
    if (sanitized.length > 0) orders.set(baseUrl, sanitized);
    else orders.delete(baseUrl);
    writeOrders(orders);
  } catch {
    return;
  }
  revision++;
  for (const cb of listeners) cb();
}

export function subscribeSuwayomiSourceOrder(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Reorders an array of sources by a persisted order of source ids. */
export function applySuwayomiSourceOrder<T extends { id: string }>(
  sources: T[],
  order: string[],
): T[] {
  if (order.length === 0) return sources;
  const used = Array.from({ length: sources.length }, () => false);
  const out: T[] = [];
  for (const id of order) {
    const idx = sources.findIndex((s, i) => !used[i] && s.id === id);
    if (idx === -1) continue;
    used[idx] = true;
    out.push(sources[idx]);
  }
  sources.forEach((s, i) => {
    if (!used[i]) out.push(s);
  });
  return out;
}

/** A comparator that sorts items by a persisted source order: ids named in
 *  `order` come first, in that order, and everything else falls back to the
 *  given name comparison (alphabetical). Used where the sources arrive as
 *  groups rather than a list, e.g. the per-source search results. */
export function bySuwayomiSourceOrder<T>(
  order: string[],
  idOf: (item: T) => string,
  nameOf: (item: T) => string,
): (a: T, b: T) => number {
  const rank = new Map(order.map((id, i) => [id, i]));
  return (a, b) => {
    const ra = rank.get(idOf(a));
    const rb = rank.get(idOf(b));
    if (ra != null && rb != null) return ra - rb;
    if (ra != null) return -1;
    if (rb != null) return 1;
    return nameOf(a).localeCompare(nameOf(b));
  };
}
