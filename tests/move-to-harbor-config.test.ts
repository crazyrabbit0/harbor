// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as endpoints from "../src/lib/config/endpoints.ts";

const config = JSON.parse(
  readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
);

test("the updater asks Harbor and trusts Harbor's key", () => {
  const { endpoints: feeds, pubkey } = config.plugins.updater;
  assert.equal(
    endpoints.HARBOR_UPSTREAM_RELEASES_URL,
    "https://github.com/HarborCommunity/Harbor/releases",
  );
  assert.deepEqual(feeds, [
    `${endpoints.HARBOR_UPSTREAM_RELEASES_URL}/latest/download/latest.json`,
  ]);
  assert.match(atob(pubkey), /minisign public key: 567EC7055C68DEE6\n/);
});

test("lists and pictures still come from this repository", () => {
  assert.match(endpoints.HARBOR_DATA_BASE, /\/crazyrabbit0\/harbor\/main\/data$/);
  assert.equal(endpoints.HARBOR_REPO_URL, "https://github.com/crazyrabbit0/harbor");
});
