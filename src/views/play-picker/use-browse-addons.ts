import { useParental } from "@/lib/parental";
import { useActiveKid } from "@/lib/profiles";
import { useViewActions } from "@/lib/view";

/** Opens the addons, or null for a person who may not go there. */
export function useBrowseAddons(): (() => void) | null {
  const { setView } = useViewActions();
  const { locked, hiddenTabs } = useParental();
  const kid = useActiveKid();
  if (kid || (locked && hiddenTabs.addons)) return null;
  return () => setView("addons");
}
