import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import * as api from "../src/lib/manga/sources/suwayomi/api.ts";
import { suwayomiAuthFor } from "../src/lib/manga/sources/suwayomi/auth-registry.ts";
import { configServer } from "../src/lib/manga/sources/suwayomi/transport.ts";
import * as store from "../src/views/manga/manga-sources-panel/suwayomi/servers-store.ts";
import { all, named, ofType, treeHarness } from "./helpers/tree-render.ts";

const panel = "src/views/manga/manga-sources-panel/suwayomi";
const one = "https://one.test/index.min.json";
const two = "https://two.test/index.min.json";

type Server = {
  /** The repositories the server holds. */
  stores: string[];
  /** The repositories that bring no extensions. */
  empty?: string[];
  refuses?: "removeExtensionStore" | "extensionStores" | "fetchExtensions";
  /** Holds the answers to what is asked from now on back until it settles. */
  waits?: Promise<void>;
};

/** Answers like Suwayomi, which refuses with an empty field beside the error and HTTP 200. */
function answer(server: Server, field: string, url: string): unknown {
  const nodes = server.stores.map((indexUrl) => ({ name: indexUrl, indexUrl }));
  if (field === server.refuses) return { data: { [field]: null }, errors: [{ message: "No" }] };
  switch (field) {
    case "aboutServer":
      return { data: { aboutServer: { version: "2" } } };
    case "removeExtensionStore":
      server.stores = server.stores.filter((kept) => kept !== url);
      return { data: { removeExtensionStore: { clientMutationId: null } } };
    case "addExtensionStore":
      server.stores = [...server.stores, url];
      return { data: { addExtensionStore: { extensionStore: { indexUrl: url } } } };
    case "fetchExtensions": {
      const extensions = server.stores
        .filter((repo) => !server.empty?.includes(repo))
        .map((storeIndexUrl) => ({ storeIndexUrl }));
      return { data: { fetchExtensions: { extensions } } };
    }
    default:
      return { data: { extensionStores: { totalCount: nodes.length, nodes } } };
  }
}

let hosts = 0;

/** The panel of one server, drawn over the real requests to it. */
async function openPanel(t: TestContext, server: Server) {
  // Harbor leaves a pause between two requests to one server.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked: string[] = [];
  let changed = 0;
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    if (!String(input).endsWith("/api/graphql")) return new Response("", { status: 404 });
    const { query, variables } = JSON.parse(String(init?.body));
    const field = /aboutServer|\w+ExtensionStore|fetchExtensions|extensionStores/.exec(query)![0];
    asked.push(field);
    const support = query.includes("totalCount");
    const reply = answer(support ? { stores: [] } : server, field, variables.url);
    await server.waits;
    return Response.json(reply);
  });
  const page = treeHarness(`${panel}/extension-repos.tsx`, {
    "lucide-react": named,
    "@/lib/i18n": {
      useT: () => (key: string, vars?: { name?: string }) =>
        vars?.name ? `${key} ${vars.name}` : key,
    },
    "../shared": { CARD: "card", INPUT: "input" },
    "@/lib/manga/sources/suwayomi/provider": api,
  });
  const props = { config: { baseUrl: `http://s${++hosts}.test` }, onChanged: () => changed++ };
  const render = () => page.render({ type: page.exports.ExtensionRepos, props });
  const settle = async () => {
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(150);
    }
    render();
  };
  render();
  await settle();
  const about = (address: string) =>
    ofType(render(), "button").find((el) => el.props["aria-label"]?.endsWith(address));
  return {
    asked,
    changed: () => changed,
    settle,
    unmount: page.unmount,
    repos: () => [one, two].filter(about),
    alerts: () => all(render()).filter((el) => el.props.role === "alert"),
    remove: async (address: string, times = 1) => {
      const button = about(address)!;
      for (let i = 0; i < times; i++) button.props.onClick();
      await settle();
    },
    add: async (address: string) => {
      ofType(render(), "input")[0].props.onChange({ target: { value: address } });
      ofType(render(), "input")[0].props.onKeyDown({ key: "Enter" });
      await settle();
    },
  };
}

type Page = Awaited<ReturnType<typeof openPanel>>;

const words = (node: any): string[] =>
  Array.isArray(node)
    ? node.flatMap(words)
    : typeof node === "string"
      ? [node]
      : node?.props
        ? words(node.props.children)
        : [];

/** The one thing the panel complains about, which every language has words for. */
async function complaint(page: Page) {
  const alerts = page.alerts();
  assert.equal(alerts.length, 1, "one message is shown");
  const said = words(alerts[0]);
  assert.ok(said.length > 0);
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: texts } = await import(`../src/lib/i18n/locales/${code}.ts`);
    for (const text of said) assert.ok(texts[text], `${code}: ${text}`);
  }
  return { said: said.join(" "), retry: ofType(alerts[0], "button")[0] };
}

test("a refused removal is told and the repository stays", async (t) => {
  const server: Server = { stores: [one, two], refuses: "removeExtensionStore" };
  const page = await openPanel(t, server);
  assert.deepEqual([page.repos(), page.alerts().length], [[one, two], 0]);
  await page.remove(one);
  await complaint(page);
  assert.deepEqual(page.repos(), [one, two]);

  server.refuses = undefined;
  await page.remove(one);
  assert.deepEqual([page.repos(), page.alerts().length], [[two], 0]);
});

test("a list that fails is not shown as empty and can be asked for again", async (t) => {
  const server: Server = { stores: [one], refuses: "extensionStores" };
  const page = await openPanel(t, server);
  const { retry } = await complaint(page);
  server.refuses = undefined;
  retry.props.onClick();
  await page.settle();
  assert.deepEqual([page.repos(), page.alerts().length], [[one], 0]);

  server.refuses = "extensionStores";
  await page.add(two);
  await complaint(page);
  assert.deepEqual(page.repos(), [one], "what is known stays");
});

test("a repository that brings no new extensions says so", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPanel(t, server);
  await page.add(two);
  assert.deepEqual([page.repos(), page.alerts().length], [[one, two], 0]);

  await page.remove(two);
  server.empty = [two];
  await page.add(two);
  const nothingNew = (await complaint(page)).said;
  assert.deepEqual(page.repos(), [one, two], "it was added all the same");

  await page.remove(two);
  assert.equal(page.alerts().length, 0);
  server.refuses = "fetchExtensions";
  await page.add(two);
  const unread = (await complaint(page)).said;
  assert.notEqual(unread, nothingNew, "what a server could not read is not called empty");
  assert.deepEqual(page.repos(), [one, two]);
});

test("an older list never replaces a newer one", async (t) => {
  const server: Server = { stores: [one], refuses: "extensionStores" };
  const page = await openPanel(t, server);
  const { retry } = await complaint(page);
  const releases: Array<() => void> = [];
  const hold = () => (server.waits = new Promise((resolve) => releases.push(resolve)));
  hold();
  retry.props.onClick();
  await page.settle();
  server.refuses = undefined;
  hold();
  retry.props.onClick();
  await page.settle();
  server.waits = undefined;
  await page.add(two);
  assert.deepEqual([page.repos(), page.alerts().length], [[one, two], 0]);
  for (const release of releases) {
    release();
    await page.settle();
    assert.deepEqual([page.repos(), page.alerts().length], [[one, two], 0]);
  }
});

test("a double click removes a repository once", async (t) => {
  const page = await openPanel(t, { stores: [one, two] });
  await page.remove(one, 2);
  assert.equal(page.asked.filter((field) => field === "removeExtensionStore").length, 1);
  assert.deepEqual([page.repos(), page.alerts().length], [[two], 0]);
});

test("a removal that ends after the page was left asks the server nothing more", async (t) => {
  const server: Server = { stores: [one] };
  const page = await openPanel(t, server);
  let release!: () => void;
  server.waits = new Promise((resolve) => (release = resolve));
  await page.remove(one);
  page.unmount();
  page.asked.length = 0;
  release();
  await page.settle();
  assert.deepEqual([page.asked, page.changed()], [["fetchExtensions"], 0]);
});

test("another server or login starts its part of the page afresh", () => {
  let active: Record<string, unknown> = {};
  const page = treeHarness(
    `${panel}/suwayomi-workspace.tsx`,
    {
      "./use-servers": { useServers: () => ({ active }) },
      "./types": { serverConfig: ({ baseUrl, auth }: any) => ({ baseUrl, auth }) },
    },
    { lenient: true },
  );
  const keyFor = (baseUrl: string, username?: string, password?: string) => {
    active = { baseUrl, auth: username ? { username, password } : undefined };
    const tree = page.render({ type: page.exports.SuwayomiWorkspace, props: {} });
    const around = all(tree).filter(
      (el) => el.key != null && all(el).some((inner) => inner.type === "ExtensionsManager"),
    );
    assert.equal(around.length, 1);
    return around[0].key;
  };
  const servers = [
    keyFor("http://a.test"),
    keyFor("http://b.test"),
    keyFor("http://a.test", "me", "old"),
    keyFor("http://a.test", "me", "new"),
    keyFor("http://a.test", "you", "new"),
  ];
  assert.equal(new Set(servers).size, servers.length);
  assert.equal(keyFor("http://a.test", "me", "old"), servers[2], "the same login stays");
});

test("a login removed from a server is not sent to it any more", async (t) => {
  const sent: Array<string | null> = [];
  t.mock.method(globalThis, "fetch", async (_input: string, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get("authorization"));
    return new Response("", { status: 404 });
  });
  const asks = async () => {
    sent.length = 0;
    const { baseUrl, auth } = store.activeServer()!;
    await api.reposSupported({ baseUrl, auth });
    assert.ok(sent.length > 0);
    return new Set(sent);
  };
  const login = new Set([`Basic ${btoa("me:old")}`]);
  const { id } = store.addServer("a", "http://login.test", { username: "me", password: "old" })!;
  assert.deepEqual(await asks(), login);
  store.updateServer(id, { auth: null });
  assert.deepEqual(await asks(), new Set([null]));

  store.updateServer(id, { auth: { username: "me", password: "old" } });
  assert.deepEqual(await asks(), login);
  store.addServer("a", "http://login.test");
  assert.deepEqual(await asks(), new Set([null]));
});

test("the login kept for an address is that of a server saved there", () => {
  localStorage.clear();
  const login = (host: string) => suwayomiAuthFor(`http://${host}/cover.jpg`);
  const old = `Basic ${btoa("me:old")}`;
  const first = store.addServer("first", "http://x.test", { username: "me", password: "old" });
  const second = store.addServer("second", "http://y.test");
  store.updateServer(second.id, { baseUrl: "http://x.test" });
  assert.equal(login("x.test"), old, "another server there without one takes nothing away");
  store.updateServer(first.id, { baseUrl: "http://z.test" });
  assert.deepEqual([login("x.test"), login("z.test")], [undefined, old], "it moves along");
  store.removeServer(first.id);
  assert.equal(login("z.test"), undefined);

  const inAddress = store.addServer("third", "http://me:old@w.test");
  assert.equal(login("w.test"), old);
  store.updateServer(inAddress.id, { baseUrl: "http://v.test" });
  assert.equal(login("w.test"), undefined);

  configServer({ baseUrl: "http://u.test", auth: { username: "me", password: "old" } });
  assert.equal(login("u.test"), old);
  store.updateServer(inAddress.id, { baseUrl: "http://u.test" });
  assert.equal(login("u.test"), undefined, "a login that was only tried out is not kept");
});
