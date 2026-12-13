import {
  normalUpdateChannel,
  selectedUpdateChannel,
  writeUpdateChannel,
} from "@/lib/updater/channel";

// Upstream account state: with it gone no runner can call the dead harbor.site account services.
const EXACT_KEYS = ["harbor.theme-session", "harbor.presence.status"];
const KEY_PREFIXES = ["harbor.theme-session.", "harbor.avatar-synced.", "harbor.sync."];

export function isUpstreamAccountKey(key: string): boolean {
  return EXACT_KEYS.includes(key) || KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** Removes leftover upstream account keys and leaves the experimental update channel; run before the first render. */
export function purgeUpstreamAccount(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && isUpstreamAccountKey(key)) localStorage.removeItem(key);
    }
  } catch {
    return;
  }
  if (selectedUpdateChannel() === "experimental") writeUpdateChannel(normalUpdateChannel());
}
