import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";

const { applyBackup, buildBackup, parseBackup, sectionOf } = await import("../src/lib/backup.ts");

const SERVERS = "harbor.manga.suwayomi.servers.v1";
const ACTIVE = "harbor.manga.suwayomi.active.v1";
const SOURCES = "harbor.manga.sources.v1";
const FAVORITES = "harbor.mangafav.v1";
const LANGUAGES = "harbor.manga.langfilter.v1";
const OPEN = "http://open.example";

const spellings = [
  "http://anna:let-me-in@manga.example",
  "HTTP://anna:let-me-in@manga.example",
  "http://anna:let-me-in@manga.example/my manga",
];

const source = (id: string, baseUrl: string) => ({ id, name: id, baseUrl, kind: "suwayomi" });

function fill(closed: string) {
  localStorage.clear();
  const stored: Record<string, unknown> = {
    [SERVERS]: [
      {
        id: "closed",
        name: "Closed",
        baseUrl: "http://manga.example",
        auth: { username: "anna", password: "let-me-in" },
      },
      { id: "open", name: "Open", baseUrl: OPEN },
    ],
    [SOURCES]: [source("closed", closed), source("open", OPEN)],
    [FAVORITES]: [
      { id: "one", title: "One", cover: `${closed}/one.jpg` },
      { id: "two", title: "Two: http://note", cover: `${OPEN}/two.jpg` },
    ],
    [`${LANGUAGES}:${closed}`]: ["en"],
    [`${LANGUAGES}:${OPEN}`]: ["de"],
    "harbor.manga.cache.v2.pages": { [`${closed}/page`]: 1, [`${OPEN}/page`]: 2 },
  };
  for (const [key, value] of Object.entries(stored)) {
    localStorage.setItem(key, JSON.stringify(value));
  }
  localStorage.setItem(ACTIVE, closed);
  localStorage.setItem("harbor.manga.activesource.v2", closed);
  localStorage.setItem("harbor.manga.resolved.v1", "{broken http://anna:let-me-in@manga.example");
}

test("a backup without the sign-ins holds no manga login, in no value and no name", async () => {
  for (const closed of spellings) {
    fill(closed);
    const { data } = await buildBackup(["manga"]);
    assert.ok(!JSON.stringify(data).includes("let-me-in"), closed);
    assert.deepEqual(JSON.parse(data[SOURCES]), [source("open", OPEN)]);
    assert.deepEqual(JSON.parse(data[FAVORITES]), [
      { id: "one", title: "One", cover: "" },
      { id: "two", title: "Two: http://note", cover: `${OPEN}/two.jpg` },
    ]);
    assert.equal(data[`${LANGUAGES}:${OPEN}`], '["de"]');
    assert.deepEqual(JSON.parse(data["harbor.manga.cache.v2.pages"]), { [`${OPEN}/page`]: 2 });
  }
});

test("the manga servers belong to the service sign-ins", async () => {
  assert.equal(sectionOf(SERVERS), "sessions");
  assert.equal(sectionOf(ACTIVE), "sessions");
  fill(spellings[0]);
  const { data } = await buildBackup(["sessions"]);
  assert.deepEqual(Object.keys(data).sort(), [ACTIVE, SERVERS].sort());
});

test("with the sign-ins every server and source comes back with its login", async () => {
  for (const sections of [undefined, ["manga", "sessions"] as const]) {
    fill(spellings[0]);
    const servers = localStorage.getItem(SERVERS);
    const sources = localStorage.getItem(SOURCES);
    assert.ok(servers && sources);
    const parsed = parseBackup(JSON.stringify(await buildBackup(sections && [...sections])));
    assert.ok(parsed.ok);
    localStorage.clear();
    await applyBackup(parsed.backup);
    assert.equal(localStorage.getItem(SERVERS), servers);
    assert.equal(localStorage.getItem(SOURCES), sources);
    assert.equal(localStorage.getItem(ACTIVE), spellings[0]);
  }
});

test("a file from before still brings its servers back under the manga section", async () => {
  fill(spellings[0]);
  const servers = localStorage.getItem(SERVERS)!;
  localStorage.clear();
  const old = {
    format: "harbor-backup",
    version: 1,
    sections: ["manga"],
    data: { [SERVERS]: servers },
  };
  const parsed = parseBackup(JSON.stringify(old));
  assert.ok(parsed.ok);
  await applyBackup(parsed.backup);
  assert.equal(localStorage.getItem(SERVERS), servers);
});
