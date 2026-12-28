// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import * as addonIdPrefixes from "../src/lib/addon-id-prefixes.ts";
import type { ResolvedAddon } from "../src/lib/addons-store/store.ts";
import { categorizeAddon, matchesRail } from "../src/lib/addons-store/store.ts";
import { all, treeHarness } from "./helpers/tree-render.ts";

const listed = (idPrefixes: unknown) =>
  ({
    manifest: { id: "a", name: "A", resources: ["stream"], types: ["series"], idPrefixes },
    transportUrl: "https://a.example/manifest.json",
    source: "harbor-local",
    installed: true,
  }) as unknown as ResolvedAddon;

test("a space around a declared prefix does not keep the addon from being asked", () => {
  const { fitsIdPrefixes, idPrefixList } = addonIdPrefixes;
  for (const declared of [" mx: ", ["tt", "mx: "], ["\tmx:"]]) {
    assert.equal(fitsIdPrefixes(declared, "mx:507:show"), true, JSON.stringify(declared));
    assert.equal(fitsIdPrefixes(declared, "kitsu:1"), false, JSON.stringify(declared));
  }
  assert.deepEqual(idPrefixList([" mx: ", " ", 7]), ["mx:"]);
});

test("the addon page sorts an addon whose id prefix is text like one with a list", () => {
  for (const anime of ["kitsu:", ["kitsu:"]]) {
    assert.equal(categorizeAddon(listed(anime)), "anime");
    assert.equal(matchesRail(listed(anime), "anime"), true);
  }
  for (const other of ["tt", ["tt"], undefined, null, 7]) {
    assert.equal(categorizeAddon(listed(other)), "streams");
    assert.equal(matchesRail(listed(other), "anime"), false);
  }
});

test("an addon's own page shows an id prefix that is written as text", () => {
  const none = () => null;
  const page = treeHarness(
    "src/views/addons/addon-detail.tsx",
    {
      "@/lib/addon-id-prefixes": addonIdPrefixes,
      "@/lib/i18n": { useT: () => (key: string) => key },
      "@/lib/platform": { isWeb: () => false },
      "@/lib/active-addon": { setActiveAddon: none },
      "@/lib/addon-store": { manifestToConfigureUrl: none, manifestToShareUrl: none },
      "@/lib/addons-store/store": { categorizeAddon: () => "streams", isAdultAddon: () => false },
      "@/lib/discord/activity-hint": { pushActivityHint: () => none },
      "@/lib/providers/stremio-addons": {
        addonSiteUrl: none,
        rateOnSiteUrl: none,
        risingEntryFor: none,
        useRising: () => [],
      },
      "@/lib/providers/stremio-addons-index": { useCommunity: none },
      "@/components/addon-logo": { AddonLogo: none, resolveAddonLogo: none },
      "./addons-types": { categoryLabel: () => "Streams" },
      "./addons-utils": { idOf: () => "a", nameOf: () => "A", resourceLabels: () => [] },
    },
    { lenient: true },
  );
  const shown = (idPrefixes: unknown) =>
    all(page.render(page.exports.AddonDetail({ resolved: listed(idPrefixes) })))
      .flatMap((el) => [el.props.children].flat())
      .filter((text) => typeof text === "string");
  assert.ok(shown("kitsu:").includes("kitsu:"));
  assert.ok(shown(["kitsu:", "mal:"]).includes("kitsu:, mal:"));
  assert.ok(shown(["", "kitsu:"]).includes("kitsu:"));
  assert.ok(shown("kitsu:").includes("ID prefixes"));
  for (const blank of ["", [" "]]) assert.ok(!shown(blank).includes("ID prefixes"));
});
