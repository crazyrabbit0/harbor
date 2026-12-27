import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";
import { all, named, treeHarness } from "./helpers/tree-render.ts";

const SERVER = "http://192.168.1.73:11480";
const HASH = "0123456789abcdef0123456789abcdef01234567";

type NativeArgs = {
  url: string;
  method: string;
  body?: string;
  timeoutMs: number;
  allowLocalNetwork: boolean;
};
type Reply = { status: number; body: unknown };

const calls: NativeArgs[] = [];
const SETTINGS = { values: { serverVersion: "harbor-engine" } };
let reply: (args: NativeArgs) => Reply | Promise<Reply> = () => ({ status: 200, body: SETTINGS });

let castStatus: Record<string, unknown> | null = null;
let statusCalls = 0;

const internals = {
  invoke: async (command: string, payload: { args: NativeArgs }) => {
    if (command === "cast_server_status") {
      statusCalls += 1;
      if (castStatus) return castStatus;
      throw new Error("status unavailable");
    }
    assert.equal(command, "harbor_fetch");
    calls.push(payload.args);
    const { status, body } = await reply(payload.args);
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return {
      status,
      ok: status < 400,
      body: Buffer.from(text).toString("base64"),
      contentType: "application/json",
    };
  },
};
Object.assign(globalThis, {
  window: globalThis,
  __TAURI_INTERNALS__: internals,
  // The webview refuses a reply without CORS headers, which Harbor's own server never sends.
  fetch: async () => {
    throw new TypeError("Failed to fetch");
  },
});
localStorage.setItem("harbor.settings", JSON.stringify({ remoteStreamServerUrl: SERVER }));

const server = await import("../src/lib/stremio-server.ts");
const { createAndListFiles } = await import("../src/lib/torrent/stremio-stream.ts");
const { bridgeRows, formatBridgeSection } = await import("../src/lib/fetch-bridge-stats.ts");
const engineStats = await import("../src/lib/torrent/engine-stats.ts");
const { fetchEngineStats } = engineStats;

const settle = () => new Promise((resolve) => setImmediate(resolve));

test.beforeEach(() => {
  calls.length = 0;
  reply = () => ({ status: 200, body: SETTINGS });
});

test("a server on another machine is probed outside the webview", async () => {
  assert.equal(await server.probeStremioServer(true, SERVER), true);
  assert.equal(calls[0].url, `${SERVER}/settings`);
  assert.equal(calls[0].timeoutMs, 1500);
});

test("a server name that resolves to a link-local address is allowed", async () => {
  assert.equal(await server.probeStremioServer(true, "http://living-room.local:11470"), true);
  assert.equal(calls[0].allowLocalNetwork, true);
});

test("a private server name stays out of the diagnostics", async () => {
  const names = [
    "living-room.local",
    "my-pc.tail1234.ts.net",
    "homeserver",
    "nas.local.",
    "box.fritz.box",
    "pc.localdomain",
  ];
  for (const name of names) await server.probeStremioServer(true, `http://${name}:11470`);
  await server.probeStremioServer(true, "http://streams.example.com:11470");
  const report = formatBridgeSection(bridgeRows()).join("\n");
  for (const name of names) assert.ok(!report.includes(name), report);
  assert.match(report, /harborFetch <local>/);
  assert.match(report, /harborFetch streams\.example\.com/);
});

test("a server that answers with an error is not ready", async () => {
  reply = () => ({ status: 500, body: SETTINGS });
  assert.equal(await server.probeStremioServer(true, SERVER), false);
});

test("another web service at the address is not a streaming server", async () => {
  const others = ["<!doctype html><title>Router</title>", [], null, {}, { error: "no" }];
  for (const body of [...others, { values: null }, { values: {} }]) {
    reply = () => ({ status: 200, body });
    assert.equal(await server.probeStremioServer(true, SERVER), false, JSON.stringify(body));
  }
});

test("the server's file list is read outside the webview", async () => {
  reply = () => ({
    status: 200,
    body: { guessedFileIdx: 1, files: [{ idx: 1, path: "Show/Show.S01E02.mkv", length: 7 }] },
  });
  const created = await createAndListFiles(HASH, ["tracker:udp://t.example:80"], null, 15000);
  assert.equal(created?.guessedFileIdx, 1);
  assert.equal(created?.files[0].name, "Show.S01E02.mkv");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].url, `${SERVER}/${HASH}/create`);
  assert.equal(calls[0].timeoutMs, 15000);
  assert.equal(calls[0].allowLocalNetwork, true);
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}").torrent, { infoHash: HASH });
});

test("stats come from the server and a server without them is not down", async () => {
  const stream = `${SERVER}/${HASH}/1`;
  reply = () => ({ status: 200, body: { peers: 4, downloaded: 900 } });
  const known = await fetchEngineStats(HASH, 1, null, undefined, stream);
  assert.equal(known.kind === "ok" && known.stats.peers, 4);
  assert.equal(calls[0].url, `${stream}/stats.json`);
  assert.equal(calls[0].timeoutMs, 5000);
  assert.equal(calls[0].allowLocalNetwork, true);

  for (const [status, kind] of [
    [200, "empty"],
    [404, "empty"],
    [500, "down"],
    [503, "down"],
  ] as const) {
    reply = () => ({ status, body: {} });
    const stats = await fetchEngineStats(HASH, 1, null, undefined, stream);
    assert.equal(stats.kind, kind, `status ${status}`);
  }
});

test("a server that stops answering gets one stats request at a time and counts as down within 25 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  let open = 0;
  let mostOpen = 0;
  reply = ({ timeoutMs }) => {
    open += 1;
    mostOpen = Math.max(mostOpen, open);
    return new Promise((_, reject) => {
      setTimeout(() => {
        open -= 1;
        reject(new Error("request timed out"));
      }, timeoutMs);
    });
  };
  const page = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const hook = hookHarness(
    "src/views/player/hooks/use-engine-stats.ts",
    "useEngineStats",
    { "@/lib/torrent/engine-stats": engineStats, "@/lib/stremio-server": server },
    { document: page },
  );
  const args = { url: `${SERVER}/${HASH}/1`, infoHash: HASH, fileIdx: 1, active: true };
  hook.render(args);
  for (let passed = 0; passed < 25_000; passed += 500) {
    await settle();
    t.mock.timers.tick(500);
  }
  await settle();
  const { genuineFailure } = hook.render(args);
  hook.unmount();
  assert.equal(mostOpen, 1);
  assert.equal(genuineFailure, true);
});

test("a browser asks the server itself", async (t) => {
  Reflect.deleteProperty(globalThis, "__TAURI_INTERNALS__");
  t.after(() => Object.assign(globalThis, { __TAURI_INTERNALS__: internals }));
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(SETTINGS));
  });
  const web = await import("../src/lib/stremio-server.ts?web");
  assert.equal(await web.probeStremioServer(true, SERVER), true);
  assert.deepEqual(asked, [`${SERVER}/settings`]);
  assert.equal(calls.length, 0);

  let signal: AbortSignal | null | undefined;
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    signal = init.signal;
    return new Promise(() => {});
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  void web.fetchFromServer(`${SERVER}/settings`, {}, 5_000);
  t.mock.timers.tick(4_999);
  assert.equal(signal?.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(signal?.aborted, true);
});

const saved: Array<Record<string, unknown>> = [];

function settingsPage(file: string, name: string, address = SERVER) {
  const t = (key: string) => key;
  const page = treeHarness(`src/views/settings/player-panel/${file}.tsx`, {
    "../icons": named,
    "@tauri-apps/api/core": { invoke: async () => null },
    "@/lib/window": { openUrl() {} },
    "./internals": { isTauri: true },
    "@/lib/settings": {
      useSettings: () => ({
        settings: { remoteStreamServerUrl: address, remoteStreamServerStrict: false },
        update: (patch: Record<string, unknown>) => saved.push(patch),
      }),
    },
    "@/lib/i18n": { t, useT: () => t },
    "@/lib/stremio-server": server,
    "../shared": named,
    "../kit": named,
    "./choice": named,
  });
  const section = { type: page.exports[name], props: {} };
  return { render: () => page.render(section), unmount: () => page.unmount() };
}

async function settingsPageText(
  file = "remote-server-section",
  name = "RemoteServerSection",
): Promise<string> {
  const page = settingsPage(file, name);
  page.render();
  await settle();
  const tree = page.render();
  page.unmount();
  return all(tree)
    .flatMap((el) => [el.props.label, el.props.children])
    .flatMap((node) => [node, ...all(node).map((el) => el.props.children)])
    .flat(Infinity)
    .filter((node) => typeof node === "string")
    .join("|");
}

test("the settings page shows a reachable server as connected", async () => {
  assert.match(await settingsPageText(), /\bConnected\b/);
  assert.equal(calls[0].url, `${SERVER}/settings`);
  assert.equal(calls[0].timeoutMs, 1500);
  assert.equal(calls[0].allowLocalNetwork, true);
});

test("the settings page shows a web page at the address as unreachable", async () => {
  reply = () => ({ status: 200, body: "<!doctype html><title>Router</title>" });
  assert.match(await settingsPageText(), /\bUnreachable\b/);
});

test("the settings page finds Harbor's own server when its status cannot be read", async () => {
  statusCalls = 0;
  assert.match(await settingsPageText("server-address-section", "ServerAddressSection"), /Running/);
  assert.equal(calls[0].url, "http://127.0.0.1:11470/settings");
  assert.equal(statusCalls, 1);
});

test("the settings page reads the server's status once per refresh", async (t) => {
  t.after(() => (castStatus = null));
  castStatus = { bundled: true, running: true, ready: true, port: 11470, last_error: null };
  statusCalls = 0;
  assert.match(await settingsPageText("server-address-section", "ServerAddressSection"), /Running/);
  assert.equal(statusCalls, 1);
});

test("a server address saved in another form still matches its stream links", (t) => {
  const before = localStorage.getItem("harbor.settings")!;
  t.after(() => localStorage.setItem("harbor.settings", before));
  localStorage.setItem(
    "harbor.settings",
    JSON.stringify({ remoteStreamServerUrl: "HTTP://NAS.local:11470/?a=1" }),
  );
  assert.equal(server.remoteStreamServerUrl(), "http://nas.local:11470");
  assert.equal(server.isBundledEngineUrl(`http://nas.local:11470/${HASH}/0`), true);
});

test("the settings page tests the address that playback uses", async () => {
  const page = settingsPage(
    "remote-server-section",
    "RemoteServerSection",
    "HTTP://NAS.local:11470/?a=1",
  );
  const input = all(page.render()).find((el) => el.type === "input")!;
  await settle();
  page.unmount();
  assert.equal(input.props.value, "http://nas.local:11470");
  assert.equal(calls[0].url, "http://nas.local:11470/settings");
});

test("a typed server address is saved the way stream links are written", async () => {
  for (const [typed, address] of [
    [" 192.168.1.50:11470/ ", "http://192.168.1.50:11470"],
    ["HTTP://NAS.local:11470/", "http://nas.local:11470"],
    ["nas.local:11470/proxy/?a=1#top", "http://nas.local:11470/proxy"],
    ["[fd7a:115c::1]:11470", "http://[fd7a:115c::1]:11470"],
    ["ftp://192.168.1.50:11470/", "ftp://192.168.1.50:11470"],
    ["not an address", "http://not an address"],
    ["  ", ""],
  ]) {
    const page = settingsPage("remote-server-section", "RemoteServerSection");
    const input = () => all(page.render()).find((el) => el.type === "input")!;
    saved.length = 0;
    input().props.onChange({ target: { value: typed } });
    input().props.onBlur();
    page.unmount();
    assert.deepEqual(saved, [{ remoteStreamServerUrl: address }], typed);
  }
});
