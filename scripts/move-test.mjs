// node scripts/move-test.mjs <move|rollback> <package folder>: moves 0.9.252 to Harbor's newest release on a GitHub machine.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const [mode, packages] = process.argv.slice(2);
const FORK = "0.9.252";
const MANIFEST = "https://github.com/HarborCommunity/Harbor/releases/latest/download/latest.json";
const OUT = join(process.cwd(), "move-test-out");
const windows = process.platform === "win32";
const mac = process.platform === "darwin";
const home = windows ? "C:\\Harbor Test" : join(homedir(), "Harbor Test");
const target = join(home, windows ? "Harbor" : mac ? "Harbor.app" : "Harbor.AppImage");
const data = windows
  ? join(process.env.APPDATA, "app.harbor")
  : join(homedir(), mac ? "Library/Application Support" : ".local/share", "app.harbor");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const run = (file, args, more) => execFileSync(file, args, { encoding: "utf8", ...more }).trim();
const failures = [];

function check(name, ok, detail = "") {
  console.log(`${ok ? "ok    " : "FAILED"} ${name}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

const ID = "p_move_a";
const settings = {
  tmdbKey: "movetest0123456789abcdef01234567",
  region: "GR",
  posterRadius: 7,
  blurEpisodes: true,
  profilePromptInterval: "never",
  defaultProfileId: ID,
};
const person = (id, name, isPrimary) => ({
  id,
  name,
  avatar: null,
  color: "#7c9cff",
  isPrimary,
  shareStremioWith: null,
  passwordHash: null,
  hideContent: null,
  lockedTabs: null,
  kid: null,
  settingsLinked: true,
  createdAt: 1700000000000,
});
const film = { id: "tt0111161", type: "movie", name: "Move Test Film", addedAt: 1700000000000 };
const seed = {
  "harbor.onboarding": { onboarded: true, nudges: { "content-advisory": true } },
  "harbor.profiles.v1": {
    profiles: [person(ID, "Move Tester", true), person("p_move_b", "Second One", false)],
    activeId: ID,
  },
  "harbor.settings.shared": settings,
  "harbor.settings": settings,
  [`harbor.auth.${ID}`]: {
    authKey: "move-test-auth-key",
    user: { _id: "movetest", email: "move@example.test" },
  },
  [`harbor.watchlist.v1.${ID}`]: [{ ...film, imdbId: film.id }],
  [`harbor.localwatchlist.v1.${ID}`]: [film],
  "harbor.manga.suwayomi.servers.v1": [
    {
      id: "move-server",
      name: "Move Server",
      baseUrl: "http://127.0.0.1:4567",
      auth: { username: "reader", password: "move-test-password" },
    },
  ],
};

const VERSION = `window.__TAURI_INTERNALS__.invoke("plugin:app|version")`;
const SNAPSHOT = `(async () => ({
  version: await ${VERSION},
  store: { ...localStorage },
  secrets: JSON.parse((await window.__TAURI_INTERNALS__.invoke("secrets_read")) || "{}"),
}))()`;
const CARD = `(() => {
  const card = document.querySelector('[class*="w-[372px]"]');
  if (!card) return null;
  const buttons = [...card.querySelectorAll("button")].map((b) => b.innerText.trim());
  return { text: card.innerText, buttons };
})()`;
const press = (label) => `(() => {
  const all = [...document.querySelectorAll('[class*="w-[372px]"] button')];
  const button = all.find((b) => b.innerText.trim() === ${JSON.stringify(label)});
  button?.click();
  return !!button;
})()`;

async function mainPage() {
  const pages = await (await fetch("http://127.0.0.1:9333/json/list")).json();
  const page = pages.find((p) => p.type === "page" && /tauri\.localhost\/?$/.test(p.url));
  if (!page) throw new Error(`no main window among ${pages.map((p) => p.url).join(", ")}`);
  return page;
}

function askPage(page, method, params) {
  return new Promise((done, fail) => {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const late = setTimeout(() => fail(new Error(`${method} got no answer`)), 20_000);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
    socket.onerror = () => fail(new Error("the debugging port closed"));
    socket.onclose = () => fail(new Error("the window closed"));
    socket.onmessage = (event) => {
      const reply = JSON.parse(event.data);
      if (reply.id !== 1) return;
      clearTimeout(late);
      if (reply.error) fail(new Error(reply.error.message));
      else done(reply.result);
      socket.close();
    };
  });
}

/** Runs code in the main window through the debugging port that the registry gives harbor.exe. */
async function throughPort(expression) {
  const how = { expression, awaitPromise: true, returnByValue: true };
  const reply = await askPage(await mainPage(), "Runtime.evaluate", how);
  if (reply.exceptionDetails) throw new Error(JSON.stringify(reply.exceptionDetails).slice(0, 400));
  return reply.result.value;
}

let order = null;
let orders = 0;
/** Runs code through the hook that move-test.yml builds into the macOS and Linux packages. */
function throughHook(js) {
  return new Promise((done, fail) => {
    const finish = (reply) => {
      clearTimeout(late);
      order = null;
      if (reply.error) fail(new Error(reply.error));
      else done(reply.value);
    };
    const late = setTimeout(() => finish({ error: "the window did not answer" }), 20_000);
    order = { id: ++orders, js, finish };
  });
}
if (!windows) {
  createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    if (request.method !== "POST") {
      response.end(JSON.stringify(order ? { id: order.id, js: order.js } : {}));
      return;
    }
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      const reply = JSON.parse(body);
      if (order?.id === reply.id) order.finish(reply);
      response.end();
    });
  }).listen(9334, "127.0.0.1");
}
const evaluate = windows ? throughPort : throughHook;

async function until(what, seconds, probe) {
  const end = Date.now() + seconds * 1000;
  let last = "";
  while (Date.now() < end) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      last = String(error);
    }
    await sleep(500);
  }
  await picture("stuck");
  throw new Error(`${what} did not happen within ${seconds} s. ${last}`);
}

async function picture(name) {
  const file = join(OUT, `${mode}-${name}.png`);
  try {
    if (windows) {
      const shot = await askPage(await mainPage(), "Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    } else if (mac) run("screencapture", ["-x", file]);
    else run("import", ["-window", "root", file]);
  } catch (error) {
    console.log(`no picture ${name}: ${error}`);
  }
}

const powershell = (command) => run("powershell.exe", ["-NoProfile", "-Command", command]);
const exe = join(target, "harbor.exe");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function installedVersion() {
  if (windows) return powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`);
  if (!mac) return sha(fs.readFileSync(target));
  return run("defaults", ["read", join(target, "Contents/Info"), "CFBundleShortVersionString"]);
}

function processes() {
  if (windows) {
    const list = powershell(
      "Get-CimInstance Win32_Process | Where-Object Name -eq 'harbor.exe' | ForEach-Object { '' + $_.ProcessId + ' ' + $_.ExecutablePath }",
    );
    return list ? list.split(/\r?\n/) : [];
  }
  if (!mac) {
    const programs = fs.readdirSync("/proc").flatMap((id) => {
      try {
        return /^\d+$/.test(id) ? [`${id} ${fs.readlinkSync(`/proc/${id}/exe`)}`] : [];
      } catch {
        return [];
      }
    });
    return programs.filter((line) => /\/\.mount_.*\/harbor$/i.test(line));
  }
  try {
    return run("pgrep", ["-fl", "Harbor.app/Contents/MacOS/"]).split("\n");
  } catch {
    return [];
  }
}

function launch() {
  const [file, args] = windows ? [exe, []] : mac ? ["open", [target]] : [target, []];
  spawn(file, args, { detached: true, stdio: "ignore" }).unref();
}

function builtPackage(end) {
  const name = fs.readdirSync(packages, { recursive: true }).find((f) => f.endsWith(end));
  if (!name) throw new Error(`no ${end} in ${packages}`);
  return join(packages, name);
}

function install() {
  fs.mkdirSync(home, { recursive: true });
  if (windows) {
    const policy =
      "HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments";
    const flags = "--remote-debugging-port=9333 --remote-allow-origins=*";
    run("reg", ["add", policy, "/v", "harbor.exe", "/t", "REG_SZ", "/d", flags, "/f"]);
    const verbatim = { windowsVerbatimArguments: true };
    execFileSync(builtPackage("-setup.exe"), ["/S", `/D=${target}`], verbatim);
  } else if (mac) run("tar", ["-xzf", builtPackage(".app.tar.gz"), "-C", home]);
  else {
    fs.copyFileSync(builtPackage(".AppImage"), target);
    fs.chmodSync(target, 0o755);
  }
}

async function plant() {
  const texts = Object.entries(seed).map(([key, value]) => [key, JSON.stringify(value)]);
  await evaluate(`(() => {
    const apply = () => ${JSON.stringify(texts)}.forEach(([k, v]) => localStorage.setItem(k, v));
    apply();
    window.addEventListener("pagehide", apply);
    setTimeout(() => location.reload(), 200);
    return true;
  })()`);
}

/** Notes what a Windows machine shows while the window stays empty, then starts Harbor once more. */
async function firstStart() {
  const ready = () => evaluate("!!window.__TAURI_INTERNALS__");
  if (!windows) return until("the first start", 180, ready);
  try {
    return await until("the first start", 90, ready);
  } catch (error) {
    console.log(`RESTARTED: ${error}`);
    const pages = await fetch("http://127.0.0.1:9333/json/list").then((r) => r.text(), String);
    console.log(pages, processes());
    const shot = join(OUT, `${mode}-empty-screen.png`);
    const draw =
      "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size);";
    try {
      powershell(`${draw} $i.Save('${shot}')`);
    } catch (reason) {
      console.log(`no picture of the screen: ${reason}`);
    }
    for (const name of fs.readdirSync(data, { recursive: true }).filter((f) => f.endsWith(".log")))
      console.log(name, fs.readFileSync(join(data, name), "utf8").slice(-4000));
    run("taskkill", ["/F", "/T", "/IM", "harbor.exe"]);
    await sleep(5_000);
    launch();
    return until("the second start", 180, ready);
  }
}

/** Reads what WebKit stored, since Harbor's own release holds no hook. */
async function storedByWebKit() {
  const { DatabaseSync } = await import("node:sqlite");
  const root = mac ? join(homedir(), "Library/WebKit/app.harbor") : data;
  const names = fs.readdirSync(root, { recursive: true });
  const files = names.filter((f) => /localstorage\.sqlite3$|\.localstorage$/i.test(f));
  console.log("storage files", files);
  const store = {};
  for (const file of files) {
    const db = new DatabaseSync(join(root, file), { readOnly: true });
    for (const { key, value } of db.prepare("SELECT key, value FROM ItemTable").all())
      store[key] = Buffer.from(value).toString("utf16le");
    db.close();
  }
  const secrets = join(data, "secrets.json");
  return { store, secrets: fs.existsSync(secrets) ? JSON.parse(fs.readFileSync(secrets)) : {} };
}

function compare(before, after) {
  for (const part of ["store", "secrets"]) {
    const old = Object.entries(before[part]);
    const now = after[part];
    const lost = old.filter(([key]) => !(key in now)).map(([key]) => key);
    const changed = old.filter(([key, v]) => key in now && now[key] !== v).map(([key]) => key);
    const added = Object.keys(now).filter((key) => !(key in before[part]));
    const kept = old.length - lost.length - changed.length;
    console.log(`${part}: ${JSON.stringify({ kept, changed, lost, added }, null, 1)}`);
  }
  fs.writeFileSync(join(OUT, `${mode}-keys.json`), JSON.stringify({ before, after }, null, 1));
}

function checkPlanted({ store, secrets }, label) {
  const everything = JSON.stringify([store, secrets]);
  const read = (key) => JSON.parse(store[key] ?? "null");
  const roster = read("harbor.profiles.v1");
  const names = String(roster?.profiles.map((p) => p.name));
  check(`${label}: both profiles`, names === "Move Tester,Second One", names);
  check(`${label}: the active profile`, roster?.activeId === ID);
  const shared = read("harbor.settings.shared") ?? {};
  for (const key of ["region", "posterRadius", "blurEpisodes", "profilePromptInterval"])
    check(`${label}: setting ${key}`, shared[key] === settings[key], String(shared[key]));
  check(`${label}: the TMDB key`, everything.includes(settings.tmdbKey));
  check(`${label}: the Stremio login`, everything.includes("move-test-auth-key"));
  check(`${label}: the watchlist`, !!store[`harbor.watchlist.v1.${ID}`]?.includes(film.name));
  check(`${label}: the local list`, !!store[`harbor.localwatchlist.v1.${ID}`]?.includes(film.name));
  const server = read("harbor.manga.suwayomi.servers.v1")?.[0];
  check(`${label}: the manga server`, server?.name === "Move Server");
  check(`${label}: its login`, everything.includes("move-test-password"));
}

function checkBackup() {
  const root = join(data, "update-recovery");
  const names = fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }) : [];
  const files = names.filter((f) => f.endsWith("profile.harbx"));
  check("one backup was saved", files.length === 1, String(files.length));
  if (!files.length) return;
  const text = fs.readFileSync(join(root, files[0]), "utf8");
  check("the backup holds the list", text.includes(film.name));
  check("the backup can bring the manga login back", text.includes("move-test-password"));
}

function checkOneInstall(version) {
  const found = installedVersion();
  check("the version in the folder", found.startsWith(version), found);
  const second = join(process.env.LOCALAPPDATA, "Harbor", "harbor.exe");
  check("no second Harbor", !fs.existsSync(second));
  const roots = ["HKCU:\\Software", "HKLM:\\Software", "HKLM:\\Software\\WOW6432Node"];
  const paths = roots.map((r) => `'${r}\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'`);
  const entries = powershell(
    `Get-ItemProperty ${paths} -ErrorAction SilentlyContinue | Where-Object DisplayName -like 'Harbor*' | ForEach-Object { $_.DisplayName + ' ' + $_.DisplayVersion + ' ' + $_.InstallLocation }`,
  );
  check("one uninstall entry", entries.split(/\r?\n/).filter(Boolean).length === 1, entries);
}

function printSetupLogs() {
  for (const name of fs.readdirSync(tmpdir()).filter((f) => f.startsWith("harbor-update-"))) {
    const log = join(tmpdir(), name, "harbor-setup.log");
    if (fs.existsSync(log)) console.log(`${log}\n${fs.readFileSync(log, "utf8")}`);
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const manifest = await (await fetch(MANIFEST)).json();
  console.log(`Harbor's newest release is ${manifest.version}`);
  install();
  console.log("installed", installedVersion());
  launch();
  await firstStart();
  await sleep(15_000);
  await plant();
  await sleep(25_000);
  const before = await until("reading the data", 60, () => evaluate(SNAPSHOT));
  check("the fork runs", before.version === FORK, before.version);
  checkPlanted(before, "before");

  const card = await until("the update card", 120, () => evaluate(CARD));
  await picture("1-card");
  console.log(card.text);
  check("the card offers Harbor", card.text.includes(manifest.version));
  check("the card tells of the move", card.text.includes("moving to the official Harbor"));
  check("the download starts", await evaluate(press("Download")));
  const ready = windows ? "Install and reopen" : "Install and restart";
  await until("the download", 900, async () => (await evaluate(CARD))?.buttons.includes(ready));
  await picture("2-downloaded");
  const old = processes();
  console.log("running before the install", old);
  await evaluate(press(ready)).catch((error) => console.log(`pressed: ${error}`));
  if (windows) await afterWindows(before, manifest, old);
  else await afterInPlace(before, manifest);
}

async function afterWindows(before, manifest, old) {
  const pidOf = (line) => line.split(" ")[0];
  const known = new Set(old.map(pidOf));
  const opened = () => processes().find((line) => !known.has(pidOf(line)));
  const first = await until("Harbor Setup opening Harbor", 300, opened);
  console.log("opened by Harbor Setup", first);
  if (mode === "rollback") {
    known.add(pidOf(first));
    run("taskkill", ["/F", "/T", "/PID", pidOf(first)]);
    await until("the old version coming back", 180, opened);
  }
  const wanted = mode === "rollback" ? FORK : manifest.version;
  await until(`${wanted} answering`, 180, async () => (await evaluate(VERSION)) === wanted);
  await sleep(40_000);
  await picture("3-after");
  const after = await evaluate(SNAPSHOT);
  printSetupLogs();
  check("the running version", after.version === wanted, after.version);
  check("nothing left waiting", !after.store["harbor.update.pending"]);
  checkOneInstall(wanted);
  checkBackup();
  checkPlanted(after, "after");
  compare(before, after);
  if (mode !== "rollback") return;
  const text = (await evaluate(CARD))?.text ?? "";
  check("the card shows the error", text.includes("did not finish updating Harbor"), text);
}

async function afterInPlace(before, manifest) {
  const image = mac ? null : await fetch(manifest.platforms["linux-x86_64"].url);
  const wanted = image ? sha(Buffer.from(await image.arrayBuffer())) : manifest.version;
  await until("the new version in place", 300, () => installedVersion().startsWith(wanted));
  await sleep(60_000);
  await picture("3-after");
  const running = processes();
  check("Harbor runs after the move", running.length > 0, running.join(" | "));
  const after = await storedByWebKit();
  const added = Object.keys(after.store).filter((key) => !(key in before.store));
  check("Harbor writes into the same storage", added.length > 0, added.slice(0, 5).join(", "));
  checkBackup();
  checkPlanted(after, "after");
  compare(before, after);
}

try {
  await main();
} catch (error) {
  failures.push(String(error));
  console.log(error);
  if (windows) printSetupLogs();
}
console.log(failures.length ? `${failures.length} failed:\n${failures.join("\n")}` : "all passed");
process.exit(failures.length ? 1 : 0);
