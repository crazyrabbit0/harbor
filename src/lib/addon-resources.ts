import type { Addon, AddonResource } from "@/lib/addons";

/** What a manifest offers. Some addons write a list with broken entries or no list at all. */
export function addonResources(
  manifest: Pick<Addon["manifest"], "resources"> | null | undefined,
): AddonResource[] {
  const declared: unknown = manifest?.resources;
  if (!Array.isArray(declared)) return [];
  return declared.filter(
    (entry) => typeof entry === "string" || typeof entry?.name === "string",
  ) as AddonResource[];
}
