// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import ts from "typescript";
import * as endpoints from "../src/lib/config/endpoints.ts";

type Handoff = typeof import("../src/lib/updater/handoff");

const SETUP =
  "https://github.com/HarborCommunity/Harbor/releases/download/v1.1.0-beta/harbor-shipyard-v1.1.0-beta-windows.exe";

// The Windows part of the manifest of Harbor 1.1.0.
const entry = {
  url: SETUP,
  signature: "signed-by-harbor",
  size: 611599360,
  payloadVersion: 1001000,
};

function harness(changes: { probe?: object; entry?: object; status?: number } = {}) {
  const asked: string[] = [];
  const staged: Record<string, unknown>[] = [];
  const probe = {
    supported: true,
    managed: false,
    payloadVersion: 0,
    installDir: "C:\\Harbor Test\\Harbor",
    platformKey: "windows-x86_64",
    appImage: false,
    ...changes.probe,
  };
  const mocks: Record<string, unknown> = {
    "@tauri-apps/api/core": {
      Channel: class {},
      invoke: async (command: string, input: Record<string, unknown>) => {
        if (command === "handoff_probe") return probe;
        staged.push(input);
      },
    },
    "@tauri-apps/api/app": { getVersion: async () => "0.9.252" },
    "@/lib/config/endpoints": endpoints,
    "@/lib/safe-fetch": {
      safeFetch: async (url: string) => {
        asked.push(url);
        const status = changes.status ?? 200;
        const installer = { "windows-x86_64": { ...entry, ...changes.entry } };
        return {
          ok: status === 200,
          status,
          json: async () => ({ version: "1.1.0", notes: "Harbor 1.1.0", installer }),
        };
      },
    },
  };
  const source = readFileSync(new URL("../src/lib/updater/handoff.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputText)(
    (name: string) => mocks[name],
    module,
    module.exports,
  );
  return { handoff: module.exports as Handoff, asked, staged };
}

test("an install without a marker gets a recoverable plan from Harbor's release", async () => {
  const h = harness();
  assert.deepEqual(await h.handoff.readHandoffPlan(), {
    version: "1.1.0",
    notes: "Harbor 1.1.0",
    url: SETUP,
    signature: "signed-by-harbor",
    size: 611599360,
    payloadVersion: 1001000,
    verifiable: true,
    recoveryProtocol: 1,
  });
  assert.deepEqual(h.asked, [
    "https://github.com/HarborCommunity/Harbor/releases/latest/download/latest.json",
  ]);
});

test("the plan is staged as recoverable", async () => {
  const h = harness();
  const plan = await h.handoff.readHandoffPlan();
  assert.ok(plan);
  await h.handoff.stageHandoff(plan, () => {});
  assert.equal(h.staged[0].recoverable, true);
});

test("an install that Harbor's installer made gets the plan too", async () => {
  const h = harness({ probe: { managed: true, payloadVersion: 9252 } });
  assert.equal((await h.handoff.readHandoffPlan())?.payloadVersion, 1001000);
});

test("a system without the installer gets no plan and asks for none", async () => {
  const h = harness({ probe: { supported: false } });
  assert.equal(await h.handoff.readHandoffPlan(), null);
  assert.deepEqual(h.asked, []);
});

const refused: [string, object][] = [
  ["without a signature", { signature: undefined }],
  ["with an empty signature", { signature: "  " }],
  ["without an address", { url: undefined }],
  ["from another repository", { url: SETUP.replace("HarborCommunity", "someone") }],
  ["from another host", { url: SETUP.replace("github.com", "github.com.example") }],
  ["that leaves the folder of releases", { url: SETUP.replace("v1.1.0-beta/", "../../../../x/") }],
  ["that is no newer", { payloadVersion: 9252 }],
  ["without a version number", { payloadVersion: undefined }],
];
for (const [name, change] of refused) {
  test(`an installer ${name} is refused`, async () => {
    assert.equal(await harness({ entry: change }).handoff.readHandoffPlan(), null);
  });
}

test("a missing feed gives no plan", async () => {
  assert.equal(await harness({ status: 404 }).handoff.readHandoffPlan(), null);
});
