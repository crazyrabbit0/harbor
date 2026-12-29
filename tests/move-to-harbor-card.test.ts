// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { componentHarness, elements } from "./helpers/component-harness.ts";

const MOVE =
  "This version of Harbor is moving to the official Harbor. Your settings, logins and lists stay and a backup is saved first. The official Harbor uses its own servers for accounts, sync and reports.";
const TEXTS = [
  MOVE,
  "Harbor's installer couldn't be verified. Try again later.",
  "Couldn't save the recovery backup. Free some storage and try again.",
  "Harbor Setup did not finish updating Harbor. Check for updates to try again.",
];
const LANGUAGES = "ar de es fr hi id it ja ko pl pt ru tr vi zh".split(" ");

function saysMove(update: Record<string, unknown>): boolean {
  const icons = "ArrowUpCircle Check ChevronDown Download Loader2 RefreshCw RotateCw X".split(" ");
  const h = componentHarness(
    "src/components/update/update-card.tsx",
    "UpdateCard",
    {
      "lucide-react": Object.fromEntries(icons.map((name) => [name, name])),
      "@/lib/updater/use-update": {
        updateAvailable: (u: { status: string }) =>
          ["available", "downloading", "downloaded"].includes(u.status),
        useUpdate: () => ({
          intent: "update",
          channel: "stable",
          status: "available",
          version: "1.1.0",
          notes: "- Fixes",
          progress: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          handoff: null,
          ...update,
        }),
      },
      "@/lib/updater/release-notes": {
        noteFromMarkdown: () => null,
        releaseNote: async () => null,
      },
      "@/lib/updater/experimental-notes": { experimentalReleaseNote: () => null },
      "@/lib/i18n": { useT: () => (key: string) => key },
      "./rich-notes": { RichNote: "RichNote" },
    },
    { requestAnimationFrame: () => 0, cancelAnimationFrame() {} },
  );
  return [...elements(h.render())].some((el) => el.props.children === MOVE);
}

test("the card explains the move until the install starts", () => {
  for (const status of ["available", "downloading", "downloaded"]) {
    assert.equal(saysMove({ status }), true, status);
    assert.equal(saysMove({ status, notes: null }), true, `${status} without release notes`);
  }
  for (const status of ["installing", "error"]) assert.equal(saysMove({ status }), false, status);
});

test("experimental builds and the return to beta are no move", () => {
  assert.equal(saysMove({ channel: "experimental" }), false);
  assert.equal(saysMove({ intent: "return-beta" }), false);
});

test("every language has its own words for the move", async () => {
  for (const lang of LANGUAGES) {
    const { default: catalog } = await import(`../src/lib/i18n/locales/${lang}.ts`);
    for (const text of TEXTS) {
      assert.ok(catalog[text] && catalog[text] !== text, `${lang}: ${text}`);
      assert.ok(
        catalog[text].includes("Harbor") || !text.includes("Harbor"),
        `${lang} names Harbor`,
      );
    }
  }
});
