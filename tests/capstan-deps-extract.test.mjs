import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const deps = fileURLToPath(new URL("../android-extension-compat/tools/deps.sh", import.meta.url));
const posix = (path) => path.replaceAll("\\", "/");

function gitShell() {
  if (process.platform !== "win32") return null;
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  const shell = resolve((git.stdout ?? "").trim(), "../../../usr/bin/sh.exe");
  return git.status === 0 && existsSync(shell) ? shell : null;
}

const shell = gitShell();
const windowsTar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
const skip = !shell || !existsSync(windowsTar) ? "needs Git for Windows and tar.exe" : false;

function extract(t, folder, { stubs = {}, env: extraEnv = {}, leftover } = {}) {
  const root = mkdtempSync(join(tmpdir(), "capstan-deps-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const lib = join(root, "zip", "dex-tools-v2.4", "lib");
  const layer = join(root, folder);
  for (const dir of [bin, lib, join(layer, "tools")]) mkdirSync(dir, { recursive: true });
  copyFileSync(deps, join(layer, "tools", "deps.sh"));
  if (leftover !== undefined) {
    mkdirSync(join(layer, "tools", "dex-tools", "lib"), { recursive: true });
    writeFileSync(join(layer, "tools", "dex-tools", "lib", "dex-tools-v2.4.jar"), leftover);
  }

  writeFileSync(join(lib, "dex-tools-v2.4.jar"), "main jar");
  writeFileSync(join(lib, "asm-9.6.jar"), "asm jar");
  writeFileSync(join(lib, "notes.txt"), "not a jar");
  const zip = join(root, "dex-tools.zip");
  execFileSync(windowsTar, ["--format", "zip", "-cf", zip, "-C", join(root, "zip"), "."]);

  const stub = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  for (const name of ["basename", "cp", "cut", "dirname", "grep", "mkdir", "rm", "tar"]) {
    stub(name, `exec /usr/bin/${name} "$@"`);
  }
  stub(
    "curl",
    `while [ "$1" != "-o" ]; do shift; done
case "$2" in *.zip) /usr/bin/cp "${posix(zip)}" "$2" ;; *) echo jar > "$2" ;; esac`,
  );
  const pins = [...readFileSync(deps, "utf8").matchAll(/^ *verify ([0-9a-f]{64}) ".*\/(.+)"$/gm)];
  assert.ok(pins.length > 0);
  const sums = pins.map(([, sum, file]) => `  *${file}) echo "${sum}  $1" ;;`).join("\n");
  stub("sha256sum", `case "$1" in\n${sums}\nesac`);
  for (const [name, body] of Object.entries(stubs)) stub(name, body);

  const env = { ...process.env, ...extraEnv };
  for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
  env.PATH = bin;
  const run = spawnSync(shell, ["tools/deps.sh"], { cwd: layer, env, encoding: "utf8" });

  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const dexTools = join(layer, "tools", "dex-tools");
  assert.deepEqual(readdirSync(dexTools), ["lib"]);
  assert.deepEqual(readdirSync(join(dexTools, "lib")).sort(), [
    "asm-9.6.jar",
    "dex-tools-v2.4.jar",
  ]);
  assert.equal(readFileSync(join(dexTools, "lib", "dex-tools-v2.4.jar"), "utf8"), "main jar");
  return run.stdout;
}

test("deps.sh extracts dex-tools on a Windows runner without unzip", { skip }, (t) => {
  extract(t, "layer with space");
});

test("deps.sh extracts dex-tools from a folder Git Bash can't translate", { skip }, (t) => {
  extract(t, "layer's copy [1]");
});

test("deps.sh extracts dex-tools with Git Bash path translation off", { skip }, (t) => {
  extract(t, "layer", { env: { MSYS_NO_PATHCONV: "1" } });
});

test("deps.sh prefers a bsdtar on the path to Windows' tar", { skip }, (t) => {
  const bsdtar = 'echo "own bsdtar"\nexec "$SYSTEMROOT/System32/tar.exe" "$@"';
  assert.match(extract(t, "layer", { stubs: { bsdtar } }), /^own bsdtar$/m);
});

test("deps.sh extracts dex-tools again after a run that left an empty jar", { skip }, (t) => {
  extract(t, "layer", { leftover: "" });
});
