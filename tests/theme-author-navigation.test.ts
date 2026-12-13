// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { flushPromises } from "./helpers/hook-harness.ts";
import { all, named, treeHarness } from "./helpers/tree-render.ts";

const root = "src/views/settings/theme-panel/custom-themes-section";

/** Renders the community browser with one theme listed, its card included. */
async function communityBrowser(theme: Record<string, unknown>) {
  const opened: string[] = [];
  const h = treeHarness(
    `${root}/community-browser.tsx`,
    {
      "../../icons": named,
      "@/components/icons/search-icon": named,
      "@/lib/theme-store": {
        browseThemes: async () => [theme],
        downloadTheme: async () => {},
        rateTheme: async () => theme,
      },
      "@/lib/i18n": {
        useT: () => (key: string, vars?: Record<string, unknown>) =>
          key.replace(/\{(\w+)\}/g, (_, name) => String(vars?.[name] ?? "")),
      },
      "./community-detail": {
        CommunityDetail: (props: { theme: { id: string } }) => (opened.push(props.theme.id), null),
      },
      "./theme-upload-flow": { ThemeUploadFlow: "ThemeUploadFlow" },
    },
    { globals: { setTimeout: () => 1, clearTimeout() {}, window: { setTimeout: () => 1 } } },
  );
  const render = () => h.render({ type: h.exports.CommunityPane, props: {} });
  render();
  await flushPromises();
  return { render, opened };
}

const storeTheme = {
  id: "th1",
  name: "Dusk",
  author: "Ada",
  authorHandle: "ada",
  cover: null,
  screenshots: [],
  swatch: ["#000"],
  ratingAvg: 4,
  downloads: 3,
};

test("the theme card opens through its sibling overlay", async () => {
  const browser = await communityBrowser(storeTheme);
  const tree = browser.render();
  const overlay = all(tree).find((el) => el.props["aria-label"] === "Open Dusk")!;
  assert.equal(overlay.type, "button");
  assert.match(overlay.props.className, /absolute inset-0 z-0/);
  overlay.props.onClick();
  browser.render();
  assert.deepEqual(browser.opened, ["th1"], "the overlay opens the theme");
});

test("a theme author with a handle is plain text, not a profile control", async () => {
  const tree = (await communityBrowser(storeTheme)).render();
  const controls = all(tree).filter(
    (el) => (el.type === "button" || el.props.role === "link") && el.props.onClick,
  );
  for (const el of controls) {
    assert.doesNotMatch(String(el.props["aria-label"] ?? ""), /Ada/, "no control names the author");
  }
  assert.ok(
    all(tree).some((el) => [el.props.children].flat().includes("Ada")),
    "the author name is still shown",
  );
});
