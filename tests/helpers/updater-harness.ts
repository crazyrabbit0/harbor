// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as experimental from "../../src/lib/updater/experimental.ts";

type Updater = typeof import("../../src/lib/updater/use-update");
type Channels = typeof import("../../src/lib/updater/channel");
type BetaReturn = typeof import("../../src/lib/updater/beta-return");
type HandoffPlan = import("../../src/lib/updater/handoff").HandoffPlan;

// Runs the real store with mocked native boundaries: no network, installer or real storage.
export function load<T>(
  path: string,
  mocks: Record<string, unknown>,
  globals: Record<string, unknown>,
): T {
  const source = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replaceAll(
    "import.meta.env.DEV",
    String(globals.__DEV__ === true),
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const module = { exports: {} };
  const require = (name: string) => {
    assert.ok(Object.hasOwn(mocks, name), `Unexpected native boundary: ${name}`);
    return mocks[name];
  };
  new Function("require", "module", "exports", ...Object.keys(globals), outputText)(
    require,
    module,
    module.exports,
    ...Object.values(globals),
  );
  return module.exports as T;
}

export function storage() {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
}

export function manifest() {
  return {
    channel: "experimental",
    version: "0.9.123",
    experimentalVersion: "0.0.1",
    buildId: "abc1234",
    notes: "Test fixes",
    platforms: {
      "windows-x86_64": {
        url: "https://example.test/0.9.123/Harbor.exe",
        signature: "signed-test-artifact",
      },
      "darwin-aarch64": {
        url: "https://example.test/0.9.123/Harbor.app.tar.gz",
        signature: "signed-mac-artifact",
      },
    },
    installer: {
      "windows-x86_64": {
        url: "https://example.test/0.9.123/Harbor-installer.exe",
        signature: "signed-test-installer",
        payloadVersion: 9123,
        size: 2048,
        recoveryProtocol: 1,
      },
    },
    returnToBeta: [
      {
        channel: "beta",
        version: "0.9.122",
        platformKey: "windows-x86_64",
        dataCompatible: true,
        recoveryProtocol: 1,
        payloadVersion: 9122,
        size: 1024,
        url: "https://example.test/updates/Harbor_0.9.122_x64-installer.exe",
        signature: "beta-signature",
      },
    ],
  };
}

export function updaterHarness(
  options: {
    beta?: boolean;
    managed?: boolean;
    platform?: string;
    version?: string;
    dev?: boolean;
  } = {},
) {
  const localStorage = storage();
  localStorage.setItem("harbor.settings", JSON.stringify({ betaUpdates: !!options.beta }));
  const calls = {
    headers: [] as unknown[],
    fetchHeaders: [] as unknown[],
    fetchUrls: [] as string[],
    nativeFetchUrls: [] as string[],
    download: 0,
    install: 0,
    close: 0,
    stage: 0,
    launch: 0,
    relaunch: 0,
    manual: 0,
    manualUrls: [] as string[],
    backup: 0,
    order: [] as string[],
  };
  const config = {
    access: "allowed" as "allowed" | "denied" | "unavailable",
    writable: true,
    raw: manifest() as unknown,
    status: 200,
    nativeRaw: null as unknown,
    nativeMissing: false,
    nativeError: null as Error | null,
    nativeWait: null as Promise<void> | null,
    downloadWait: null as Promise<void> | null,
    installPreparation: null as (() => void) | null,
    signatureFailure: false,
    backupFailure: false,
    launchFailure: false,
    probeMissing: false,
    plan: null as HandoffPlan | null,
  };
  const recovery = {
    setItemWithRecovery: (key: string, value: string) => {
      if (!config.writable) return false;
      localStorage.setItem(key, value);
      return true;
    },
  };
  const channel = load<Channels>(
    "src/lib/updater/channel.ts",
    { "@/lib/storage-recovery": recovery },
    { localStorage },
  );
  const betaReturn = load<BetaReturn>(
    "src/lib/updater/beta-return.ts",
    {
      "./experimental": experimental,
      "./channel": channel,
    },
    { localStorage },
  );
  const handle = {
    version: "0.9.123",
    body: "Test fixes",
    get rawJson() {
      return config.nativeRaw ?? config.raw;
    },
    async close() {
      calls.close++;
    },
    async download() {
      calls.download++;
      if (config.downloadWait) await config.downloadWait;
      if (config.signatureFailure) throw new Error("Signature verification failed");
    },
    async install() {
      calls.install++;
      calls.order.push("install");
    },
  };
  const handoff = {
    async probeHandoff() {
      if (config.probeMissing) return null;
      return {
        supported: !options.platform || options.platform.startsWith("windows"),
        managed: options.managed !== false,
        payloadVersion: 9121,
        installDir: "test",
        platformKey: options.platform ?? "windows-x86_64",
      };
    },
    async readHandoffPlan() {
      return config.plan;
    },
    async stageHandoff() {
      calls.stage++;
      if (config.downloadWait) await config.downloadWait;
      if (config.signatureFailure) throw new Error("Signature verification failed");
    },
    async launchHandoff() {
      calls.launch++;
      calls.order.push("launch");
      if (config.launchFailure) throw new Error("Launch failed");
    },
  };
  const updater = load<Updater>(
    "src/lib/updater/use-update.ts",
    {
      react: { useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot() },
      "@tauri-apps/plugin-updater": {
        async check(init: unknown) {
          calls.headers.push(init);
          if (config.nativeWait) await config.nativeWait;
          if (config.nativeError) throw config.nativeError;
          return config.nativeMissing ? null : handle;
        },
      },
      "@tauri-apps/plugin-http": {
        async fetch(url: string) {
          calls.nativeFetchUrls.push(url);
          if (config.nativeWait) await config.nativeWait;
          return {
            ok: config.status >= 200 && config.status < 300,
            status: config.status,
            async json() {
              return config.raw;
            },
          };
        },
      },
      "@/lib/safe-fetch": {
        async safeFetch(url: string, init: { headers?: unknown } = {}) {
          calls.fetchUrls.push(url);
          calls.fetchHeaders.push(init.headers);
          if (config.nativeWait) await config.nativeWait;
          return {
            ok: config.status >= 200 && config.status < 300,
            status: config.status,
            async json() {
              return config.raw;
            },
          };
        },
      },
      "@/lib/config/endpoints": {
        HARBOR_API_BASE: "https://example.test",
        HARBOR_RELEASES_URL: "https://github.com/crazyrabbit0/harbor/releases",
        HARBOR_UPSTREAM_RELEASES_URL: "https://github.com/HarborCommunity/Harbor/releases",
      },
      "@/lib/i18n": { t: (s: string) => s },
      "./channel": channel,
      "./experimental": experimental,
      "./experimental-access": {
        currentExperimentalAccess: () => config.access === "allowed",
        subscribeExperimentalAccess: () => () => {},
        verifyExperimentalAccess: async () => config.access,
      },
      "./beta-return": betaReturn,
      "./handoff": handoff,
      "@/lib/backup": { buildBackup: async () => ({ format: "harbor-backup", data: {} }) },
      "@tauri-apps/api/app": {
        async getVersion() {
          return options.version ?? "0.9.121";
        },
      },
      "@tauri-apps/api/core": {
        async invoke(command: string) {
          if (command === "handoff_save_backup") {
            calls.backup++;
            calls.order.push("backup");
            if (config.backupFailure) throw new Error("Backup failed");
          }
          config.installPreparation?.();
        },
      },
      "@tauri-apps/plugin-process": {
        async relaunch() {
          calls.relaunch++;
        },
      },
      "@/lib/window": {
        openUrl(url: string) {
          calls.manual++;
          calls.manualUrls.push(url);
        },
      },
    },
    {
      __DEV__: options.dev,
      localStorage,
      window: { __TAURI_INTERNALS__: {}, addEventListener() {}, setInterval() {} },
      navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
      fetch: async (url: string, init: { headers?: unknown }) => {
        calls.fetchUrls.push(url);
        calls.fetchHeaders.push(init.headers);
        if (url.includes("/experimental/")) throw new TypeError("CORS blocked immutable history");
        if (config.nativeWait) await config.nativeWait;
        return {
          ok: config.status >= 200 && config.status < 300,
          status: config.status,
          async json() {
            return config.raw;
          },
        };
      },
      AbortSignal: {}, // Older supported WebViews have no AbortSignal.timeout.
      setTimeout: (fn: () => void, ms: number) => {
        if (ms === 600) fn();
        return 0;
      },
    },
  );
  return { updater, channel, betaReturn, localStorage, recovery, config, calls };
}
