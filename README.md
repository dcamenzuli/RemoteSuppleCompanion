# Remote Supple Companion

Remote Supple Companion is the shared-data variant of Supple Companion for World of Warcraft: Forever. It keeps the same reference pages, character planner and per-character plans as Supple Companion, and adds a Host Connection panel that syncs app data through HostSuppleCompanion on a local network.

The full app and host split works like this:

- `SuppleCompanion` is the portable Windows app with a local `app-data/companion-data.json` file.
- `HostSuppleCompanion` is the Windows host service and installer that stores one shared data file on a machine that is always on.
- `RemoteSuppleCompanion` is this repo. It builds for Windows and Android. Each build works offline from a local cache and syncs with the host when it can reach it.

## Differences from Supple Companion

- The home page has a Host Connection section with Host URL, Token, Test Connection, Save and Sync, Sync Now and Upload App-Data controls.
- Character writes go to a local cache first. Sync with the host runs on app start, after edits and from Sync Now.
- The cache and host data use the same JSON document, with `updatedAt` stamps on changed characters and tombstones for deletes. Sync merges records by timestamp and retries on a revision conflict.
- The build has its own product name, executable name and app identifier, `gg.wowforever.companion.remote`.
- Connection details stay in `app-data/remote-config.json` and are never written into the shared data file.

Everything else, such as the races page, planner, talent planner, armory import, professions, crafting calculator, checklist and notes, is shared with `SuppleCompanion`.

## Host setup

Install the HostSuppleCompanion installer from the `HostSuppleCompanion` releases page on the Windows machine that stays on. Setup creates the Windows service, opens TCP port 47832 on private and domain networks and writes `connection.txt` to `C:\ProgramData\SuppleCompanionHost`.

Open `connection.txt` and note two values:

- `URL`, such as `http://192.168.1.50:47832`
- `Token`, a generated code used as a bearer token

The host stores its data in `C:\ProgramData\SuppleCompanionHost\companion-data.json`. Run the host installer, service and API from the `HostSuppleCompanion` repo.

## Connect the app to the host

Open Remote Supple Companion and find the Host Connection section on the home page.

1. Enter the host URL from `connection.txt`.
2. Enter the token.
3. Press Test Connection to check the host and token.
4. Press Save and Sync.

The app saves the URL and token locally and starts syncing. When both devices point at the same host, changes on one device reach the other after the next sync. When the host is unreachable, changes stay in the local cache and upload later. The host service only runs on the local network and the token is the only access check, so do not forward its port from the internet.

## Upload existing app-data

To seed the host from an existing Supple Companion install, open the Host Connection section and find **Set up the host from an existing app-data folder**.

1. Press Choose companion-data.json and pick `app-data\companion-data.json` from the old install.
2. Press Upload App-Data.

The app sends the file to the host import endpoint, merges it with any data already on the host by timestamp, updates the local cache and shows the character count. If the host file is empty, the uploaded data becomes the host data. If the old install is older than `0.3.0`, open the updated Supple Companion from that folder once so the old browser storage is migrated to `companion-data.json` first.

## Android

The Android app uses the same Host Connection screen and shared data flow. The host URL needs the host's LAN address, for example `http://192.168.50.50:47832`. App data and the host token stay in the app's private storage.

Android 17 and newer ask for nearby devices permission on first launch. This is the local network permission needed to reach the host. Allow it so sync can connect to the host on the local network.

Install the APK from a release with the Android package name `gg.wowforever.companion.remote`. The release APK is signed with the local Android debug key so it can be sideloaded. Keep the debug keystore if you want future builds to update the installed app without uninstalling it first.

To build the Android APK, install Android Studio, the Android SDK Platform 37, Build-Tools 36.0.0 and NDK 29.0.14206865, set `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME`, add the four Rust Android targets and install the Tauri 2 CLI. Then run:

```powershell
tauri android build --apk --ci --target aarch64 x86_64
zipalign -f -p 4 src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release-unsigned.apk src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release-aligned.apk
apksigner sign --ks "$env:USERPROFILE\.android\debug.keystore" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out "dist\Remote Supple Companion.apk" src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release-aligned.apk
```

`zipalign` and `apksigner` are in the Android SDK Build-Tools folder.

## Requirements

Windows build:

- Windows 10 or 11 with the WebView2 runtime
- Rust with the MSVC toolchain from rustup
- Visual Studio Build Tools with the Desktop development with C++ workload

Android build:

- Android Studio with SDK Platform 37, Build-Tools 36.0.0, NDK 29.0.14206865 and platform-tools
- Rust Android targets `aarch64-linux-android`, `armv7-linux-androideabi`, `i686-linux-android` and `x86_64-linux-android`
- Tauri 2 CLI

Node is not needed for the Windows build.

## Run from source

```powershell
cd src-tauri
cargo run
```

The first build downloads the Tauri crates and can take several minutes.

## Build the portable executable

```powershell
cd src-tauri
cargo build --release
```

The build writes `src-tauri/target/release/remote-supple-companion.exe`. Copy or rename that file to `Remote Supple Companion.exe`. The `dist/` folder is ignored by git. Built executables and Android packages are attached to GitHub releases.

## Storage

On Windows the local cache lives in `app-data/companion-data-cache.json` next to the executable. On Android it lives in the app's private data folder. It holds the cached document, the last host revision, a pending flag and the last sync status. The host URL and token are kept in `remote-config.json` in the same local folder. Nothing is written to `%APPDATA%` on Windows. The portable `app-data` override is turned off on Android because mobile apps have no writable folder next to the executable.

On first run, existing `wowforever.characters.v1` localStorage data is moved into the local cache. The host keeps the authoritative copy in `companion-data.json`, using a wrapper with `revision`, `updatedAt` and `document`. The app reads and writes the host through these endpoints:

- `GET /api/v1/ping` checks the service and token.
- `GET /api/v1/store` returns the host wrapper.
- `PUT /api/v1/store` writes a document with `baseRevision` and returns HTTP 409 with the current wrapper when the revision does not match.
- `POST /api/v1/import` accepts an existing `companion-data.json` file and imports its document with the same revision check.

## Pages

- `web/index.html` is the home page with Host Connection, armory import and tracked characters grouped by Alliance and Horde.
- `web/races.html` lists the nine races, their factions, available classes, racial abilities and the class and race matrix.
- `web/planner.html` builds a character from faction, race, class, role, name and two professions.
- `web/character.html` holds the plan for one saved character. Open it from a character tile or with `character.html?id=<characterId>`.

All links and asset paths in `web/` are relative.

## Character features

Each character can be marked Planned or Created. Created characters have a level from 1 to 60. Talent points start at level 10 and increase by one per level, so a level 20 character has 11 points and a level 60 character has 51.

Each character record holds status, level, gender, current talents, a Level 60 talent plan, profession skills, a crafting calculator, checklist and notes. The Level 60 planner records one press per planned level and shows progress plus a next talent strip at the top of the talent planner. The craft calculator pulls recipe data from warcraftforever.com. The armory import and Refresh Character buttons read character pages from wowforeverdata.com. Edit Character changes name, gender, faction, race, class and role. Delete Character removes the record and adds a tombstone for sync.

## Project layout

```text
web/                     static UI, no build step
  index.html             home page and Host Connection
  races.html             races and factions reference
  planner.html           character builder
  character.html         per-character plan
  assets/store.js        shared cache, save queue and sync calls
  assets/                CSS, JavaScript, art, icons, fonts and game data
src-tauri/               Tauri 2 shell in Rust for Windows and Android
  src/lib.rs             commands and app setup
  src/remote.rs          host HTTP client, cache, merge rules and app-data upload
  src/main.rs            entry point
  tauri.conf.json        window and portable storage settings
  gen/android/           Android Studio project and manifest settings
  icons/                 app icons
```

## Keeping both app repos in line

Feature work starts in `SuppleCompanion`, then gets merged into this repo from its `upstream` remote. Remote-specific code stays in `src-tauri/src/remote.rs` and the Host Connection block in `web/index.html`, so merges stay small. Both repos share `web/assets/store.js` and the same JSON document format.

## Network calls

The web pages do not load third party scripts. Rust commands in `src-tauri` make outbound requests:

- `fetch_wowforeverdata` reads armory search results and armory pages from `wowforeverdata.com`.
- `fetch_warcraftforever` reads recipe and item records from `warcraftforever.com`.
- `fetch_avatar_data_url` downloads a character avatar from `render.worldofwarcraft.com` and returns a data URL for offline use.
- Host sync commands read and write the HostSuppleCompanion HTTP API on the local network.

## References and credits

Unofficial personal fan project. World of Warcraft and WoW: Forever names, icons and artwork belong to Blizzard Entertainment.

| Source | What it supplied |
| --- | --- |
| [TheOrcDev/warcraftcn-ui](https://github.com/TheOrcDev/warcraftcn-ui) | Frame, plaque, button and surface art, plus the 9-slice layout approach |
| [wowforever.gg races page](https://wowforever.gg/en/races/) | Race, faction and class data, dated 30 October 2026 |
| [Wowhead Forever profession guide](https://www.wowhead.com/forever/guide/wow-forever-profession-pairings-by-class-35082) | Leveling profession pairs by class |
| [talentsforever.com](https://talentsforever.com) | Talent trees, rank text and icons, CC BY 4.0, data export dated 21 December 2026 | |
| [wowforeverdata.com](https://wowforeverdata.com) | Armory search, character pages, profession values, talent points, realm labels and avatar URLs |
| [warcraftforever.com](https://warcraftforever.com) | Recipe, reagent and item data from its public data API |
| [Warcraft Tavern Forever races guide](https://www.warcrafttavern.com/forever/guides/races/) | Male and female race portrait images |
| [Blizzard render service](https://render.worldofwarcraft.com) | Character avatar images |
| [LifeCraft on DaFont](https://www.dafont.com/lifecraft.font) | Wordmark font, by Eliot Truelove |
| [wowforever.one art page](https://wowforever.one/art) | Reference for the official WoW: Forever logo artwork |
| Google Fonts | Bundled font files in `web/assets/fonts.css` |
