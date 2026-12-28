import { Library, Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  addExtensionRepo,
  listExtensionRepos,
  removeExtensionRepo,
  type ExtensionRepo,
  type ServerConfig,
} from "@/lib/manga/sources/suwayomi/provider";
import { useT } from "@/lib/i18n";
import { CARD, INPUT } from "../shared";

function repoHost(indexUrl: string): string {
  try {
    const u = new URL(indexUrl);
    if (!/^(?:raw\.githubusercontent|(?:www\.)?github)\.com$/.test(u.host)) return u.host;
    return u.pathname.split("/").filter(Boolean).slice(0, 2).join("/");
  } catch {
    return indexUrl;
  }
}

const said = (e: unknown) => (e instanceof Error ? e.message : "");

export function ExtensionRepos({
  config,
  onChanged,
}: {
  config: ServerConfig;
  onChanged: () => void;
}) {
  const t = useT();
  const [supported, setSupported] = useState(true);
  const [repos, setRepos] = useState<ExtensionRepo[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  /** What is wrong with the server itself, whatever it was asked. */
  const serverTrouble = (message: string): string | null => {
    if (message === "suwayomi_auth") return t("Wrong username or password");
    if (message === "suwayomi_graphql_unreachable") return t("Could not reach this server");
    return null;
  };

  const refresh = () => setReload((n) => n + 1);

  useEffect(() => {
    let cancelled = false;
    listExtensionRepos(config)
      .then((list) => {
        if (cancelled) return;
        setRepos(list);
        setListError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        if (said(e) === "repos_unsupported") setSupported(false);
        else setListError(serverTrouble(said(e)) ?? t("Could not load this list."));
      });
    return () => {
      cancelled = true;
    };
  }, [config.baseUrl, config.auth?.username, config.auth?.password, reload]);

  const change = async (run: () => Promise<void>, failed: (message: string) => string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const unchanged = await run()
      .then(() => false)
      .catch((e) => {
        const message = said(e);
        setError(serverTrouble(message) ?? failed(message));
        return message === "invalid_url" || message === "repos_unsupported";
      })
      .finally(() => {
        busyRef.current = false;
        setBusy(false);
      });
    if (unchanged) return;
    // Only the answer may have got lost, so a failure is followed by a look at the server as well.
    refresh();
    onChanged();
  };

  const add = async (value: string) => {
    if (!value.trim()) return;
    await change(
      async () => {
        const brought = await addExtensionRepo(config, value.trim());
        // Another address may have been typed meanwhile.
        setUrl((now) => (now === value ? "" : now));
        if (brought === null)
          setError(t("The repository was added, but its extensions could not be read."));
        else if (!brought)
          setError(t("The repository was added, but it brings no new extensions."));
      },
      (message) =>
        message === "invalid_url"
          ? t("That does not look like a repository URL")
          : message === "repos_unsupported"
            ? t("This server is too old to add repos from Harbor")
            : t("The server could not load that repository"),
    );
  };

  const remove = (indexUrl: string) =>
    change(
      () => removeExtensionRepo(config, indexUrl),
      () => t("Couldn't remove. Try again."),
    );

  if (!supported) return null;

  return (
    <div className={`flex flex-col gap-3 px-5 py-4 ${CARD}`}>
      <div className="flex items-center gap-2 text-ink-muted">
        <Library size={16} />
        <span className="text-[13.5px] font-semibold text-ink">{t("Extension repositories")}</span>
      </div>
      <p id="extension-repo-hint" className="text-[13px] leading-relaxed text-ink-muted">
        {t(
          "Paste the address of a repository's index file or its GitHub page. Only add repositories you trust.",
        )}
      </p>

      {listError && (
        <div role="alert" className="flex items-center gap-3 text-[13px] font-medium text-danger">
          <span>{listError}</span>
          <button
            type="button"
            onClick={() => {
              setError(null);
              refresh();
            }}
            className="h-9 shrink-0 rounded-lg bg-raised px-3 text-ink ring-1 ring-edge-soft transition-all hover:bg-elevated active:scale-95 motion-reduce:active:scale-100"
          >
            {t("Try again")}
          </button>
        </div>
      )}

      {repos.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {repos.map((r) => (
            <div
              key={r.indexUrl}
              className="flex items-center gap-3 rounded-xl bg-canvas px-3.5 py-2.5 ring-1 ring-edge-soft"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[14px] font-semibold text-ink">{r.name}</span>
                <span className="truncate text-[12px] text-ink-subtle">{repoHost(r.indexUrl)}</span>
              </span>
              <button
                type="button"
                onClick={() => void remove(r.indexUrl)}
                disabled={busy}
                aria-label={t("Remove {name}", { name: r.name })}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-raised text-ink-subtle ring-1 ring-edge-soft transition-all hover:text-danger active:scale-95 disabled:opacity-50 motion-reduce:active:scale-100"
              >
                <Trash2 size={16} strokeWidth={2} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex gap-2.5">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void add(url);
          }}
          placeholder="https://example.com/index.min.json"
          aria-label={t("Add a repository")}
          aria-describedby="extension-repo-hint"
          inputMode="url"
          autoCapitalize="off"
          spellCheck={false}
          className={`${INPUT} min-w-0 flex-1`}
        />
        <button
          type="button"
          onClick={() => void add(url)}
          disabled={busy || !url.trim()}
          className="flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-[14.5px] font-semibold text-canvas transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
        >
          {busy ? (
            <Loader2 size={17} className="animate-spin" />
          ) : (
            <Plus size={17} strokeWidth={2.4} />
          )}
          {t("Add")}
        </button>
      </div>

      {/* One message is enough when the change and the list fail for the same reason. */}
      {error && error !== listError && (
        <p role="alert" className="text-[13px] font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
