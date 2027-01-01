# CTRL

A Windows 11 control centre built with Tauri 2, React, TypeScript, Tailwind CSS and Rust.

## Install and update

1. Download the latest `CTRL_..._x64-setup.exe` from [Releases](https://github.com/spac3d3v/CTRL/releases/latest).
2. Run it. It installs over an older copy and keeps your settings.
3. Later, use **Settings > Check for updates**.

The installer has no Windows publisher signature, so SmartScreen warns about it and Smart App
Control blocks it. The update key only protects the in-app update download.

## Run from source

Install the requirements below, then double-click `run-local.cmd`.

## Publishing a new version

Raise the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push
to `main`. GitHub tests and builds it on Windows and publishes the release. This needs two repository
secrets: `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep a private copy of
both: without them, installed copies cannot be updated in-app.

## Requirements

- Windows 11 with the WebView2 runtime (preinstalled; the installer fetches it if missing)
- [Node.js](https://nodejs.org) 22 or later
- [Rust](https://rustup.rs) stable, MSVC toolchain
- Visual Studio Build Tools with "Desktop development with C++"

## Commands

| Task | Command |
| --- | --- |
| Install dependencies | `npm install` |
| Run in development | `npm run app:dev` |
| Production build and installer | `npm run app:build` |
| Frontend tests | `npm test` |
| Rust business-logic tests | `npm run test:rust` |

A local production build also needs the signing key, or add `-- --config src-tauri/unsigned.conf.json`.
The installer is written to `src-tauri\target\release\bundle\nsis\`.
It installs for the current user, so it needs no administrator rights. It is unsigned, so SmartScreen
will warn; sign it with your own certificate before giving it to others
([Tauri signing guide](https://v2.tauri.app/distribute/sign/windows/)).

## New in 0.11.0

Xora redesign: tabs and toolbar like Explorer, a Home page with your folders and drives, Windows icons and picture previews, date groups, large icon and details views, and a details panel.

## New in 0.10.0

- The file explorer is now its own app, **Xora**, with its own window, icon and updates. Install it from the [latest release](https://github.com/spac3d3v/CTRL/releases/latest) (`Xora_..._x64-setup.exe`).
- CTRL no longer has a Files page.
- Build Xora with `npm run build:xora`, then `cd xora && npx tauri build`.

## New in 0.9.0

- See-through Windows 11 glass (Mica) behind the app. It follows the Windows "Transparency effects" setting.
- Simpler sidebar with six places: Home, Files, Clean up, Speed, Control and Settings. Related pages are tabs.

## New in 0.8.1

- Updates show a progress bar while downloading.

## New in 0.8.0

A **Boost** page:

- **Game boost:** high performance power, Game Mode, no background recording or sleeping, all undone by Stop.
- **Speed check:** points out full memory or drives, a busy app, many startup programs and long uptime.
- **Close apps you are not using:** recognised apps are marked as suggestions. Nothing is ticked or closed
  for you, and Windows and security processes are not listed.
- **Slow down** a busy app without closing it.
- **Speed switches:** Game Mode, game recording, animations and transparency.

Software cannot make hardware faster. These free up what is being wasted.

## New in 0.7.0

- **Phone view:** watch this PC's usage on your phone over your own Wi-Fi. Turn it on under
  **Desktop** and scan the code. It is view only, needs no app store and is off by default.
- A failed update now keeps its error message on screen.

## New in 0.6.0

- Desktop widgets, shortcuts that work in any program, a tray icon and Windows preferences.

## Layout

```
src/                    React interface (pages, components, typed API in lib/)
src-tauri/src/          Windows integrations, one module per area
src-tauri/crates/ctrl-core/   Platform-independent rules and their tests
src-tauri/capabilities/ The only permissions the window is granted
```

## How it stays safe

- No shell, filesystem or HTTP plugins. The interface can call only the listed commands.
- Settings pages come from a fixed list. Apps launch only if Windows listed them.
- Ending a process needs confirmation. Critical, Windows, security, other-session and CTRL's own
  processes are refused, and a reused process ID is detected.
- Startup entries are disabled with the reversible flag Task Manager uses. Nothing is removed.
  (The one exception: turning off CTRL's own "start at sign-in" removes the value CTRL created.)
- Cleanup is limited to the user's Temp, CrashDumps and D3DSCache folders, lists files first, skips
  recent files and links, and re-checks each file before deleting it. Deletion is permanent.
- The duplicate cleaner compares file contents, ticks nothing for you, keeps at least one copy of each,
  re-checks files first and uses the Recycle Bin. Internal drives only; system, app and cloud-synced
  files are skipped.
- Nothing requests elevation. No telemetry. It goes online only to check for updates.
- The phone view answers only devices on the local network that have the secret link, and only with
  readings. It uses plain HTTP, so use it on a network you trust. Data is stored in `%APPDATA%\app.ctrl.desktop\config.json`.

## Limits

- **Power mode:** the Windows 11 slider has no documented API, so CTRL switches classic power plans
  and opens Settings for power mode.
- **Uninstall:** opens Windows "Installed apps", where you pick the app.
- **Startup:** entries for all users are read-only (they need administrator rights). Store app startup
  tasks and scheduled tasks are not listed.
- **Explorer:** skips links, junctions and cloud-synced folders such as OneDrive, so totals can be
  lower than Windows reports. It stops after 1.5 million items.
- **Brightness:** needs a laptop panel or a monitor with DDC/CI.
- No temperature readings.
- Widgets and shortcuts work only while CTRL is running. Widgets set to stay on the desktop are
  hidden behind other windows.
- **Xora (separate app):** browse, search, preview, open and recycle single files. Copy, move, rename and recycle use the Windows file engine. Windows, program
  and app data folders cannot be changed. Video and audio play in the preview if WebView2 supports the
  format. Dragging files to or from other programs is not supported.

## Test checklist on Windows

- [ ] CPU, memory, disk and uptime roughly match Task Manager
- [ ] GPU figure moves under load
- [ ] Battery state changes when the charger is unplugged (laptop)
- [ ] Volume and mute change, and follow keyboard volume keys
- [ ] Brightness works on the built-in panel and any external monitor
- [ ] Power plan changes; keep-awake appears in `powercfg /requests` (run as administrator)
- [ ] Apps list is populated; desktop and Store apps both launch
- [ ] Disabling a startup entry shows as disabled in Task Manager, and re-enabling works
- [ ] Ending Notepad works; protected processes offer no End button
- [ ] Folder scan can be stopped; cleanup reports locked files rather than failing
- [ ] Duplicate cleaner: try a folder of test copies first and restore one from the Recycle Bin
- [ ] Xora: on test copies, try copy, move, rename, zip, unzip, drag and drop, and recycle then restore
- [ ] Xora: preview a picture, a video and a song with Space
- [ ] App icons appear
- [ ] Boost: start and stop, then check the power plan is as before
- [ ] Boost: close and slow down a test app such as Notepad
- [ ] Phone view: scan the code, then check it stops answering when turned off
- [ ] Widgets: open each, drag them, restart CTRL and check they return to the same place
- [ ] Shortcuts work while another program is in front
- [ ] Each Windows preference changes Windows and can be switched back
- [ ] Check for updates finds a newer release and installs it
- [ ] A routine launches its apps and settings pages
- [ ] Start at sign-in and start minimised behave after signing out and in
