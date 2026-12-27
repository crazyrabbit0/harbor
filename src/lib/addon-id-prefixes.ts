/** The id prefixes a manifest declares; some addons write a single one as text instead of a list. */
export function idPrefixList(declared: unknown): string[] {
  const list: unknown[] = Array.isArray(declared) ? declared : [declared];
  return list.filter((prefix): prefix is string => typeof prefix === "string" && !!prefix.trim());
}

/** Whether an id fits the declared prefixes; without any, every id does. */
export function fitsIdPrefixes(declared: unknown, id: string): boolean {
  const prefixes = idPrefixList(declared);
  return prefixes.length === 0 || prefixes.some((prefix) => id.startsWith(prefix));
}
