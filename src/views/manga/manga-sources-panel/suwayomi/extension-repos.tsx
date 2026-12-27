import { Library, Loader2, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  addExtensionRepo,
  listExtensionRepos,
  removeExtensionRepo,
  reposSupported,
  type ExtensionRepo,
  type ServerConfig,
} from "@/lib/manga/sources/suwayomi/provider";
import { useT } from "@/lib/i18n";
import { CARD, INPUT } from "../shared";

function repoHost(indexUrl: string): string {
  try {
    const u = new URL(indexUrl);
    if (!/^(?:raw\.githubusercontent|(?:www\.)?github)\.com$/.test(u.host)) return u.host;
    return u.pathname.split("/").slice(1, 3).join("/");
  } catch {
    return indexUrl;
  }
}

export function ExtensionRepos({
  config,
  onChanged,
}: {
  config: ServerConfig;
  onChanged: () => void;
}) {
  const t = useT();
  const key = `${config.baseUrl}\0${config.auth?.username ?? ""}\0${config.auth?.password ?? ""}`;
  const [supportState, setSupportState] = useState<{ key: string; supported: boolean } | null>(
    null,
  );
  const supported = supportState?.key === key ? supportState.supported : null;
  const [repos, setRepos] = useState<ExtensionRepo[]>([]);
  const [listFailed, setListFailed] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestRef = useRef(0);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback((from: ServerConfig) => {
    const requestId = ++requestRef.current;
    listExtensionRepos(from)
      .then((list) => {
        if (requestRef.current !== requestId) return;
        setRepos(list);
        setListFailed(false);
      })
      .catch(() => {
        if (requestRef.current === requestId) setListFailed(true);
      });
  }, []);
  const refresh = () => load(config);
  // The probe is keyed by server identity; a new config object for the same server is not a change.
  const configRef = useRef(config);
  useLayoutEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    let cancelled = false;
    const config = configRef.current;
    reposSupported(config)
      .then((ok) => {
        if (cancelled) return;
        setSupportState({ key, supported: ok });
        if (ok) load(config);
      })
      .catch(() => {
        if (!cancelled) setSupportState({ key, supported: false });
      });
    return () => {
      cancelled = true;
      requestRef.current++;
    };
  }, [key, load]);

  const add = async (value: string) => {
    const v = value.trim();
    if (!v || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const work = async () => {
      const brought = await addExtensionRepo(config, v);
      if (!aliveRef.current) return;
      setUrl("");
      if (brought === null)
        setError(
          t("Could not reach the extension list. Check your server connection and try again."),
        );
      else if (!brought) setError(t("The repository was added, but it brings no new extensions."));
      refresh();
      onChanged();
    };
    await work()
      .catch((e) => {
        const msg = e instanceof Error ? e.message : "";
        setError(
          msg === "invalid_url"
            ? t("That does not look like a repository URL")
            : msg === "repos_unsupported"
              ? t("This server is too old to add repos from Harbor")
              : msg === "suwayomi_graphql_unreachable"
                ? t("Could not reach this server")
                : t("The server could not load that repository"),
        );
      })
      .finally(() => {
        busyRef.current = false;
        setBusy(false);
      });
  };

  const remove = async (indexUrl: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const work = async () => {
      await removeExtensionRepo(config, indexUrl);
      if (!aliveRef.current) return;
      refresh();
      onChanged();
    };
    await work()
      .catch(() => setError(t("Couldn't remove. Try again.")))
      .finally(() => {
        busyRef.current = false;
        setBusy(false);
      });
  };

  if (supported === false) return null;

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

      {listFailed && (
        <div role="alert" className="flex items-center gap-3 text-[13px] font-medium text-danger">
          <span>{t("Could not load this list.")}</span>
          <button
            type="button"
            onClick={refresh}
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

      {error && (
        <p role="alert" className="text-[13px] font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
