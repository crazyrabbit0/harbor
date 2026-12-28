import { Fragment, useState } from "react";
import type { MangaSummary } from "@/lib/manga/types";
import { BrowseSources } from "./browse-sources";
import { ExtensionsManager } from "./extensions-manager";
import { ServersSection } from "./servers-section";
import { useServers } from "./use-servers";
import { serverConfig } from "./types";
import { activateServerSource } from "./open-bridge";

export function SuwayomiWorkspace({ onOpen }: { onOpen?: (id: string) => void }) {
  const { active } = useServers();
  const config = active ? serverConfig(active) : null;
  const inUse = JSON.stringify(config);
  // React shows keys in its warnings, so the key is a count and not the login itself.
  const [shown, setShown] = useState({ inUse, count: 0 });
  if (shown.inUse !== inUse) setShown({ inUse, count: shown.count + 1 });

  const open = (item: MangaSummary) => {
    if (!active) return;
    activateServerSource(active);
    onOpen?.(item.id);
  };

  return (
    <div className="flex flex-col gap-6">
      <ServersSection />
      {/* What is listed belongs to one server, so another server or login starts afresh. */}
      {config && (
        <Fragment key={shown.count}>
          <ExtensionsManager config={config} />
          <BrowseSources config={config} onOpen={open} />
        </Fragment>
      )}
    </div>
  );
}
