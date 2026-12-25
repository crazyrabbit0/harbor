// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { componentHarness, findElement, stubModule } from "./helpers/component-harness.ts";

const offerOf = (offsetSec: number, ratio = 1) => ({
  candidate: { kind: "affine", offsetSec, ratio },
});
type Offer = ReturnType<typeof offerOf>;

function popover() {
  const { render } = componentHarness(
    "src/components/player/autosync/autosync-popover.tsx",
    "AutosyncPopover",
    {
      "lucide-react": stubModule(),
      "@/lib/i18n": { useT: () => (s: string) => s },
      "@/lib/player/sub-sync": stubModule(),
      "@/lib/subtitles/autosync/asr-model-progress": {
        useAsrModelProgress: () => ({ active: false, received: 0, total: 0 }),
      },
    },
    { window: { setTimeout: () => 1, clearTimeout: () => {} } },
  );
  const taken: number[] = [];
  /** The panel's props once the popover shows `offer`, or `status` when there is none. */
  const panel = (offer: Offer | null, status = "synced") => {
    const handle = {
      status: offer ? "offer" : status,
      offer,
      applyOffer: () => offer && taken.push(offer.candidate.offsetSec),
    };
    render({ handle });
    // State set during a render shows in the next pass.
    const body = findElement(render({ handle }), (el) => "onApplyOffer" in (el.props ?? {}));
    return body?.props ?? {};
  };
  return { taken, panel };
}

test("a new offer can be used after the one before it could not be applied", () => {
  const { taken, panel } = popover();
  const first = offerOf(4);
  panel(first).onApplyOffer();
  assert.equal(panel(first).acting, "offer");
  const next = panel(offerOf(9));
  assert.equal(next.acting, null);
  assert.equal(next.correction, "+9s");
  next.onApplyOffer();
  assert.deepEqual(taken, [4, 9]);
});

test("the panel never shows the shift of an earlier offer", () => {
  const { panel } = popover();
  assert.equal(panel(offerOf(4)).correction, "+4s");
  assert.equal(panel(offerOf(0, 1.04)).correction, "", "an offer that only changes the speed");
  assert.equal(panel(offerOf(4)).correction, "+4s");
  assert.equal(panel(null).correction, "", "an automatic sync that replaced the offer");
});

test("a sync still shows the shift of the offer the user took", () => {
  const { panel } = popover();
  const offer = offerOf(4);
  panel(offer).onApplyOffer();
  panel(offer);
  assert.equal(panel(null).correction, "+4s");
});

test("a sync that follows an offer that could not be applied shows no shift", () => {
  const failed = popover();
  failed.panel(offerOf(4)).onApplyOffer();
  failed.panel(null, "error");
  assert.equal(failed.panel(null).correction, "");

  const replaced = popover();
  replaced.panel(offerOf(4)).onApplyOffer();
  replaced.panel(offerOf(9));
  assert.equal(replaced.panel(null).correction, "");
});

test("Big Picture can undo every sync on screen", () => {
  for (const [status, shown] of [
    ["synced", true],
    ["best-effort", true],
    ["declined", false],
  ] as const) {
    const Chip = () => null;
    const { render } = componentHarness(
      "src/views/big-picture/player/bp-subtitle-tune.tsx",
      "BpSubtitleSync",
      {
        "lucide-react": stubModule(),
        "@/components/player/autosync/autosync-store": {
          useAutoSyncHandle: () => ({ status, offer: null }),
        },
        "@/lib/player/sub-presets": stubModule(),
        "@/lib/settings": stubModule(),
        "../bp-i18n": { useBpT: () => (s: string) => s },
        "./bp-subtitle-parts": { ...stubModule(), Chip, Row: "div", offsetLabel: () => "0.0s" },
      },
    );
    const tree = render({ canSync: true, delaySec: 0, onDelay: () => {} });
    const revert = findElement(tree, (el) => el.type === Chip && el.props.label === "Revert");
    assert.equal(Boolean(revert), shown, status);
  }
});
