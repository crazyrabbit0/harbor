# Move the fork's users to Harbor

## Why

Harbor is developed again at `HarborCommunity/Harbor`. This fork should end, without leaving its users on a version that never updates again and without losing their settings, logins and lists.

## Approaches

1. **One last fork release (chosen).** v0.9.252 carries Harbor's update address and key. Its next update is Harbor itself. Users update twice. The app can explain the move, save a backup and install into the same folder.
2. **Sign Harbor's files with the fork's key.** The fork's feed offers them directly. One update and no build, but on Windows it opens Harbor's setup window and an install in a custom folder can end up with a second copy.

Changing only the address does not work: installed forks accept only files signed with the fork's key.

## What users get

- v0.9.252 arrives like every update before it.
- After that the update card offers Harbor's newest release. It says that this version is moving to Harbor, that settings, logins and lists stay and that Harbor uses its own servers for accounts, sync and reports.
- A backup is saved before the install. Without a backup nothing is installed.
- Windows installs into the folder in use and goes back to the old version when Harbor does not start. macOS and the AppImage are replaced in place.
- `.deb` and Flatpak do not update inside the app. The README and the release page tell those users where to get Harbor.

## Rules

- Merging into `main` starts a release, so the branch stays out of `main` until a Harbor release contains #286, #287, #297, #299 and #300.
- Only files under `https://github.com/HarborCommunity/Harbor/releases/download/` with a valid signature by Harbor's key are installed.
- `HARBOR_DATA_BASE` keeps pointing at this repository. Installed versions load lists and pictures from it, so the repository and `harbor-deps` stay online after archiving.
- Backups leave out manga server logins unless "Service sign-ins" is chosen.
- An addon with `null` in its `resources` does not crash the app.

## Not part of this

- New features in the fork.
- Porting more fork-only changes to Harbor.
- Intel Macs, which the fork no longer builds for.

## Testing

- The update runs on a GitHub Windows machine with made-up data, never on a user's computer: the app and the installer share one ID, one data folder and one uninstall entry with a real install.
- A copy of real data is read by Harbor's own storage code on this computer. It is not uploaded.
- macOS and the AppImage get the same start and data check on GitHub machines as far as they can run there.

## After the release

1. WinGet gets v0.9.252 as the last version.
2. The release and WinGet workflows are turned off.
3. Open issues get an answer, each shown to the owner first.
4. The owner confirms before the repository is archived.
