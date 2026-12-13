import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/updater-manifest.mjs", import.meta.url));

function writeRelease(files) {
  const root = mkdtempSync(join(tmpdir(), "harbor-manifest-"));
  const assets = join(root, "upload");
  const sigs = join(root, "sigs");
  mkdirSync(assets);
  mkdirSync(sigs);
  for (const [name, signed] of files) {
    writeFileSync(join(assets, name), "x");
    if (signed) writeFileSync(join(sigs, `${name}.sig`), `sig-of-${name}\n`);
  }
  const notes = join(root, "notes.md");
  writeFileSync(notes, "- Fixes\n");
  const run = spawnSync(process.execPath, [SCRIPT, "1.2.3", assets, sigs, notes], {
    encoding: "utf8",
  });
  let manifest = null;
  try {
    manifest = JSON.parse(readFileSync(join(assets, "latest.json"), "utf8"));
  } catch {}
  rmSync(root, { recursive: true, force: true });
  return { status: run.status, stderr: run.stderr, manifest };
}

const EVERY_PLATFORM = [
  ["Harbor_1.2.3_x64-setup.exe", true],
  ["Harbor_1.2.3_aarch64.app.tar.gz", true],
  ["Harbor_1.2.3_x86_64.app.tar.gz", true],
  ["Harbor_1.2.3_amd64.AppImage", true],
  ["Harbor_1.2.3_aarch64.AppImage", true],
];

test("latest.json lists every signed platform with its URL and inline signature", () => {
  const { status, manifest } = writeRelease(EVERY_PLATFORM);
  assert.equal(status, 0);
  assert.deepEqual(Object.keys(manifest.platforms).sort(), [
    "darwin-aarch64",
    "darwin-x86_64",
    "linux-aarch64",
    "linux-x86_64",
    "windows-x86_64",
  ]);
  assert.equal(
    manifest.platforms["darwin-x86_64"].url,
    "https://github.com/crazyrabbit0/harbor/releases/download/v1.2.3/Harbor_1.2.3_x86_64.app.tar.gz",
  );
  assert.equal(manifest.platforms["windows-x86_64"].signature, "sig-of-Harbor_1.2.3_x64-setup.exe");
  assert.equal(manifest.version, "1.2.3");
  assert.equal(manifest.notes, "- Fixes");
});

test("a release without the macOS Intel build still gets latest.json, without that platform", () => {
  const { status, manifest, stderr } = writeRelease(
    EVERY_PLATFORM.filter(([name]) => !name.includes("x86_64.app")),
  );
  assert.equal(status, 0, stderr);
  assert.equal(manifest.platforms["darwin-x86_64"], undefined);
  assert.deepEqual(Object.keys(manifest.platforms).sort(), [
    "darwin-aarch64",
    "linux-aarch64",
    "linux-x86_64",
    "windows-x86_64",
  ]);
});

test("a release without a required platform or its signature is refused", () => {
  for (const missing of [
    "Harbor_1.2.3_x64-setup.exe",
    "Harbor_1.2.3_aarch64.app.tar.gz",
    "Harbor_1.2.3_amd64.AppImage",
    "Harbor_1.2.3_aarch64.AppImage",
  ]) {
    const absent = writeRelease(EVERY_PLATFORM.filter(([name]) => name !== missing));
    assert.notEqual(absent.status, 0, `${missing} absent`);
    assert.equal(absent.manifest, null, `${missing} absent`);
    const unsigned = writeRelease(
      EVERY_PLATFORM.map(([name, signed]) => [name, name === missing ? false : signed]),
    );
    assert.notEqual(unsigned.status, 0, `${missing} unsigned`);
  }
});
