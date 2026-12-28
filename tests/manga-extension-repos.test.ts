import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { LANGUAGES } from "../src/lib/i18n/languages.ts";
import { addExtensionRepo } from "../src/lib/manga/sources/suwayomi/api.ts";
import { extensionRepoUrls } from "../src/lib/manga/sources/suwayomi/base-url.ts";
import { all, named, ofType, treeHarness } from "./helpers/tree-render.ts";

const panel = "src/views/manga/manga-sources-panel";
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Every text drawn inside a node. */
function texts(node: any): string[] {
  if (Array.isArray(node)) return node.flatMap(texts);
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object") return [];
  return texts("rendered" in node ? node.rendered : node.props?.children);
}

/** Every language has its own words for each of these. */
async function translated(keys: string[]) {
  for (const { code } of LANGUAGES) {
    if (code === "en") continue;
    const { default: words } = await import(`../src/lib/i18n/locales/${code}.ts`);
    const missing = keys.filter((key) => !words[key] || words[key] === key);
    assert.deepEqual(missing, [], code);
  }
}

const saved = { name: "Mine", indexUrl: "https://saved.test/manga/index.pb", isLegacy: false };

async function openPanel(repo = saved, failure?: string) {
  const added: string[] = [];
  const page = treeHarness(`${panel}/suwayomi/extension-repos.tsx`, {
    "lucide-react": named,
    "@/lib/i18n": { useT: () => (key: string) => `t:${key}` },
    "../shared": { CARD: "card", INPUT: "input" },
    "@/lib/manga/sources/suwayomi/provider": {
      listExtensionRepos: async () => [repo],
      addExtensionRepo: async (_config: unknown, url: string) => {
        if (failure) throw new Error(failure);
        added.push(url);
        return true;
      },
    },
  });
  const props = { config: { baseUrl: "http://srv" }, onChanged: () => {} };
  const render = () => page.render({ type: page.exports.ExtensionRepos, props });
  render();
  await settle();
  const input = () => ofType(render(), "input")[0];
  const type = async (address: string) => {
    input().props.onChange({ target: { value: address } });
    ofType(render(), "button").at(-1)!.props.onClick();
    await settle();
  };
  return { added, render, input, type };
}

test("extension repositories come only from the user", async () => {
  const { added, render, input, type } = await openPanel();
  const own = texts(render()).filter((text) => !text.startsWith("t:"));
  assert.deepEqual(own, ["Mine", "saved.test"], "only the saved repository is shown");
  assert.equal(ofType(render(), "button").length, 2, "one to remove it, one to add");
  assert.ok(all(render()).every((el) => el.props.href === undefined));
  assert.equal(new URL(input().props.placeholder).host, "example.com");
  await type("https://mine.test/index.min.json");
  assert.deepEqual(added, ["https://mine.test/index.min.json"]);
});

test("the field has a name of its own and is described by what to paste", async () => {
  const { render, input } = await openPanel();
  const hint = ofType(render(), "p");
  assert.equal(hint.length, 1);
  assert.ok(hint[0].props.id);
  assert.equal(input().props["aria-describedby"], hint[0].props.id);
  const heading = texts(ofType(render(), "span")[0])[0];
  assert.notEqual(input().props["aria-label"], heading);
  for (const said of [input().props["aria-label"], texts(hint[0]).join("")]) {
    assert.match(said, /^t:./);
    await translated([said.slice(2)]);
  }
});

test("a saved repository shows its owner on GitHub and its host elsewhere", async () => {
  for (const [indexUrl, shown] of [
    ["https://raw.githubusercontent.com/owner/repo/repo/index.min.json", "owner/repo"],
    ["https://github.com/owner/repo/raw/repo/index.pb", "owner/repo"],
    ["https://github.com//owner/repo/raw/repo/index.pb", "owner/repo"],
    ["https://www.github.com/owner/repo/raw/repo/index.pb", "owner/repo"],
    ["https://mine.test:8443/manga/index.pb", "mine.test:8443"],
    ["https://mine.test/index.pb", "mine.test"],
  ]) {
    const { render } = await openPanel({ ...saved, indexUrl });
    assert.ok(texts(render()).includes(shown), `${indexUrl} shows ${shown}`);
  }
});

test("a repository address is understood the way a browser shows it", () => {
  const both = (folder: string, old = folder) => [`${folder}/index.pb`, `${old}/index.min.json`];
  const github = (path: string) =>
    both(
      `https://github.com/owner/repo/raw/${path}`,
      `https://raw.githubusercontent.com/owner/repo/${path}`,
    );
  const file = (path: string) => [`https://github.com/owner/repo/raw/${path}`];
  for (const [typed, expected] of [
    ["https://github.com/owner/repo", github("repo")],
    ["https://github.com/owner/repo.git", github("repo")],
    ["https://github.com/owner/repo?tab=readme-ov-file#readme", github("repo")],
    ["https://github.com/owner/repo/tree/feat/v2", github("feat/v2")],
    ["www.github.com/owner/repo", github("repo")],
    ["https://github.com/owner/repo/blob/repo/index.min.json", file("repo/index.min.json")],
    ["https://github.com/owner/repo/blob/a/b/index.json?plain=1#L1", file("a/b/index.json")],
    ["https://github.com/owner/repo/raw/repo/index.pb?token=1#L1", file("repo/index.pb?token=1")],
    [
      "https://github.com/owner/repo/releases/download/v1/index.json?key=1",
      ["https://github.com/owner/repo/releases/download/v1/index.json?key=1"],
    ],
    ["mine.test/index.min.json", ["https://mine.test/index.min.json"]],
    ["  https://mine.test/index.pb#top ", ["https://mine.test/index.pb"]],
    ["mine.test:8443/manga/", both("https://mine.test:8443/manga")],
    ["https://mine.test", both("https://mine.test")],
    ["mine.test/", both("https://mine.test")],
    ["https://github.com:8443/owner/repo", both("https://github.com:8443/owner/repo")],
    ["http://192.168.1.10:8080/index.json", ["http://192.168.1.10:8080/index.json"]],
  ] as [string, string[]][]) {
    assert.deepEqual(extensionRepoUrls(typed), expected, typed);
  }
  assert.deepEqual(extensionRepoUrls("https://mine.test/manga?key=1"), [
    "https://mine.test/manga/index.pb?key=1",
    "https://mine.test/manga/index.min.json?key=1",
  ]);
  for (const typed of [
    "",
    "manga",
    "index.min.json",
    "owner/repo",
    "ftp://mine.test/index.json",
    "javascript:alert(1)",
    "https://github.com/owner",
    "https://mi ne.test/index.json",
    "https://https://mine.test/index.json",
    "https://ftp://mine.test/index.json",
    "192.168.1.10:8080/index.json",
  ]) {
    assert.deepEqual(extensionRepoUrls(typed), [], typed);
  }
});

test("a server that does not answer is told apart from a refused repository", async () => {
  for (const [failure, told] of [
    ["suwayomi_graphql_unreachable", "Could not reach this server"],
    ["repo_rejected", "The server could not load that repository"],
  ]) {
    const { render, type } = await openPanel(saved, failure);
    await type("https://mine.test/index.pb");
    assert.ok(texts(render()).includes(`t:${told}`), failure);
    await translated([told]);
  }
});

test("a repository that still has the old index file can be added by its page", async (t) => {
  const page = "https://github.com/owner/repo";
  const newer = `${page}/raw/repo/index.pb`;
  const older = "https://raw.githubusercontent.com/owner/repo/repo/index.min.json";
  let has: string[] = [];
  let asked: string[] = [];
  let broken: (() => Response) | null = null;
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    if (!String(input).endsWith("/api/graphql")) return new Response("", { status: 404 });
    const { query, variables } = JSON.parse(String(init?.body));
    if (!query.includes("addExtensionStore")) return Response.json({ data: {} });
    asked.push(variables.url);
    if (broken) return broken();
    const extensionStore = { indexUrl: variables.url };
    return has.includes(variables.url)
      ? Response.json({ data: { addExtensionStore: { extensionStore } } })
      : Response.json({
          data: { addExtensionStore: null },
          errors: [{ message: "HTTP error 404" }],
        });
  });
  const add = async (files: string[], typed = page) => {
    has = files;
    asked = [];
    await addExtensionRepo({ baseUrl: "http://srv.test" }, typed);
    return asked;
  };
  assert.deepEqual(await add([newer, older]), [newer], "one address is enough");
  assert.deepEqual(await add([older]), [newer, older]);
  await assert.rejects(add([]), { message: "repo_rejected" });
  assert.deepEqual(asked, [newer, older]);
  await assert.rejects(add([], newer), { message: "repo_rejected" });
  assert.deepEqual(asked, [newer], "a file is asked for as it was typed");
  await assert.rejects(add([], "manga"), { message: "invalid_url" });
  assert.deepEqual(asked, []);

  for (const answer of [
    () => new Response("", { status: 401 }),
    () => {
      throw new TypeError("offline");
    },
  ]) {
    broken = answer;
    await assert.rejects(add([older]), { message: "suwayomi_graphql_unreachable" });
    assert.deepEqual(asked, [newer], "a server that does not answer is asked once");
  }
});

test("the guide and a foreign repository's card do not promise a large catalogue", async () => {
  const keys = new Set<string>();
  const t = (key: string) => {
    keys.add(key);
    return key;
  };
  const show = async (file: string, name: string, props = {}) => {
    const page = treeHarness(
      `${panel}/${file}.tsx`,
      {
        "@/lib/i18n": { useT: () => t },
        "@/lib/manga/plugins": {
          browseRepo: async () => ({ plugins: [], foreign: { kind: "mangayomi", count: 3 } }),
          installedPluginsSync: () => [],
        },
      },
      { lenient: true },
    );
    const render = () => page.render({ type: page.exports[name], props });
    render();
    await settle();
    return render;
  };
  const guide = await show("setup-guide", "SetupGuide");
  ofType(guide(), "button")[0].props.onClick();
  guide();
  const card = await show("extensions/repo-card", "RepoCard", { url: "https://mine.test/a.json" });
  card();
  const help = [...keys].filter((key) => /suwayomi|sources/i.test(key));
  assert.ok(help.length > 8, `only ${help.length} texts were shown`);
  assert.deepEqual(
    help.filter((key) => /hundreds|largest/i.test(key)),
    [],
  );
  await translated(help);
});
