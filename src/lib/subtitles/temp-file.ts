import { invoke } from "@tauri-apps/api/core";

/** Writes a short-lived subtitle for mpv to `<temp>/harbor-subs/<folders>/<name>`, or to app data when that fails. */
export async function writeTempSubtitle(
  name: string,
  text: string,
  isCurrent: () => boolean,
  ...folders: string[]
): Promise<string | null> {
  const { appDataDir, join, tempDir } = await import("@tauri-apps/api/path");
  const write = async (root: string, ...parts: string[]) => {
    if (!root.trim()) throw new Error("folder path is empty");
    const path = await join(root, "harbor-subs", ...parts, name);
    await invoke("save_text_file", { path, contents: text });
    return path;
  };
  try {
    return await write(await tempDir(), ...folders);
  } catch {
    if (!isCurrent()) return null;
    // The startup sweep empties only "prepared" in app data; "saved" and "selected" there are kept.
    return write(await appDataDir(), "prepared");
  }
}
