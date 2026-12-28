const API_SUFFIXES = ["/api/v1", "/api/graphql", "/graphql", "/api"];

function stripApiSuffixes(path: string): string {
  let out = path.replace(/\/+$/, "");
  let changed = true;
  while (changed) {
    changed = false;
    const lower = out.toLowerCase();
    for (const suffix of API_SUFFIXES) {
      if (lower.endsWith(suffix)) {
        out = out.slice(0, out.length - suffix.length).replace(/\/+$/, "");
        changed = true;
        break;
      }
    }
  }
  return out;
}

export function normalizeSuwayomiBase(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/.+/i.test(trimmed)) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const path = stripApiSuffixes(u.pathname);
  const creds = u.username || u.password ? `${u.username}:${u.password}@` : "";
  return `${u.protocol}//${creds}${u.host}${path}`;
}

const INDEX_FILE = /\.(?:json|pb)$/i;

function githubRepoUrls({ pathname, search }: URL): string[] {
  const [owner, name, view, ...rest] = pathname.split("/").filter(Boolean);
  if (!owner || !name) return [];
  const repo = `${owner}/${name.replace(/\.git$/i, "")}`;
  const raw = `https://github.com/${repo}/raw`;
  const inside = rest.join("/");
  if (INDEX_FILE.test(inside)) {
    if (view === "releases") return [`https://github.com/${repo}/releases/${inside}${search}`];
    return [`${raw}/${inside}${view === "raw" ? search : ""}`];
  }
  const branch = (view === "tree" && inside) || "repo";
  return [
    `${raw}/${branch}/index.pb`,
    `https://raw.githubusercontent.com/${repo}/${branch}/index.min.json`,
  ];
}

/** The index files an address typed by the user can mean, best guess first; none if it is no address. */
export function extensionRepoUrls(raw: string): string[] {
  const typed = raw.trim();
  // A host copied without its scheme. A bare IP address is left out, since those rarely have https.
  const bare = /^(?:[\w-]+\.)+[a-z][\w-]*(?::\d+)?\//i.test(typed);
  let u: URL;
  try {
    u = new URL(bare ? `https://${typed}` : typed);
  } catch {
    return [];
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return [];
  // "https://https://..." reads as a host named https.
  if (/^(?:https?|ftp)$/.test(u.hostname)) return [];
  if (/^(?:www\.)?github\.com$/.test(u.host)) return githubRepoUrls(u);
  u.hash = "";
  let path = u.pathname;
  while (path.endsWith("/")) path = path.slice(0, -1);
  const files = INDEX_FILE.test(path) ? [path] : [`${path}/index.pb`, `${path}/index.min.json`];
  return files.map((file) => {
    u.pathname = file;
    return u.href;
  });
}

/** One spelling for a server's address, without the login in it. Anything else stays as it is. */
export function credentialFreeBase(base: string): string {
  const normalized = normalizeSuwayomiBase(base);
  if (!normalized) return base;
  const u = new URL(normalized);
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** The login written in an address, if there is one. */
export function addressLogin(base: string): { username: string; password: string } | undefined {
  const normalized = normalizeSuwayomiBase(base);
  if (!normalized) return undefined;
  const { username, password } = new URL(normalized);
  if (!username && !password) return undefined;
  return { username: decoded(username), password: decoded(password) };
}
