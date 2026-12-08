# Freehand (Unofficial Windows)

> **Unofficial community build. Not affiliated with, sponsored or endorsed by Microsoft. FreeHand is Microsoft's project.**

This repository builds and publishes a native Windows x64 installer of [FreeHand](https://github.com/microsoft/FreeHand), covering the CLI, the background web server and the desktop app. It runs without WSL. It holds only a patch against an upstream release tag, the build scripts, and GitHub Actions workflows. The installers are on the [Releases](https://github.com/saharben/freehand-windows/releases) page.

Report problems here, not to the FreeHand project.

## Install

1. **Install Git for Windows.** It's required: FreeHand runs the model's commands, `!commands` and hooks with its `bash.exe`. Get it from [gitforwindows.org](https://gitforwindows.org/) or run `winget install --id Git.Git -e`.
2. **Download the installer.** Get `Freehand-Unofficial-Windows-<version>-x64-Setup.exe` from the [latest release](https://github.com/saharben/freehand-windows/releases/latest). You can check it against `SHA256SUMS.txt` with `Get-FileHash .\Freehand-Unofficial-Windows-*.exe`.
3. **Run it.** The installer is **not code-signed**, so Windows SmartScreen shows *"Windows protected your PC"*. Choose **More info**, then **Run anyway**. It installs per user and lets you choose the folder.
4. **Open it.** Start **Freehand (Unofficial Windows)** from the Start menu, then sign in from the app or with `freehand login`.

Sessions, settings and credentials are kept in `%USERPROFILE%\.freehand`. The app's own state lives in `%APPDATA%\Freehand (Unofficial Windows)`.

## Updates

**Where updates come from:** only this repository's releases. The app never reads Microsoft's release feeds (`latest-mac.yml`, `latest-linux.yml`). On Windows it reads `latest.yml`, and only from the release it picked here.

**When it checks:** 15 seconds after the app starts, and whenever you choose **Help → Check for Updates…**. If nothing is newer, the startup check stays silent.

**How you're asked:** nothing happens without your say.
- When a newer release exists, the app asks *"Freehand X is available — Download / Later"*.
- After the download, it asks *"Restart and install / Later"*.
- It won't install while tasks or integrated terminals are running.

**How the download is verified:** the installer is unsigned, so the updater doesn't check an Authenticode signature. electron-updater skips that check when no `publisherName` is configured. It does verify the SHA-512 recorded in `latest.yml`.

**SmartScreen:** it can warn again when an updated installer runs, because unsigned files build reputation slowly.

**Channels:** this follows upstream's update channel, set in upstream's `package.json`.
- On the `preview` channel (FreeHand 0.1.x), every release here is offered.
- On the `stable` channel, only `<version>-win.<n>` builds of stable upstream versions are offered.

### Versions

Each release is `<upstream version>-win.<n>`. For example, `0.1.3-win.1` is the first Windows build of FreeHand v0.1.3, and `0.1.3-win.2` is a rebuild with a fixed patch. An upstream prerelease becomes `<upstream prerelease>.win.<n>`, for example `0.2.0-beta.1.win.1`. Releases are tagged `v<version>`.

Why this scheme:
- It's ordinary SemVer precedence, which is how both the app and electron-updater compare versions (`semver.gt`).
- Rebuilds order by `n`, compared numerically.
- A newer upstream version always wins: `0.1.4-win.1` > `0.1.3-win.9`.
- `win` sorts after `alpha`, `beta`, `preview` and `rc`, so `0.2.0-win.1` > `0.2.0-rc.1.win.3`.

Build metadata (`+win.1`) would be ignored by SemVer precedence, and an invented 4th number isn't SemVer, so neither was used. Local builds default to `<upstream>-win.0`, which every published build of the same upstream version replaces.

## How it's built (GitHub Actions)

| Workflow | Trigger | What it does |
|---|---|---|
| [`build.yml`](.github/workflows/build.yml) | Manual (upstream tag, default `latest`); called by `release.yml` | On `windows-latest`, it does the following, but never publishes: <ol><li>Clones `microsoft/FreeHand` at the tag and applies `patches/freehand-windows-native.patch`.</li><li>Runs the required tests (the Windows port tests and the updater tests), and upstream's whole Python suite for information.</li><li>Freezes the CLI (PyInstaller) and builds the NSIS installer with `--publish never`.</li><li>Verifies `latest.yml` against the installer.</li><li>Smoke-tests a silent install: `freehand.exe --version`, the background server (`/api/ping`, `/api/shutdown`), the desktop app's own smoke check, then a silent uninstall.</li><li>Uploads the files and logs.</li></ol> |
| [`release.yml`](.github/workflows/release.yml) | Manual; called by `watch-upstream.yml` | Runs `build.yml`, verifies again, then publishes the release `v<version>` (not a prerelease, marked latest). It uploads the installer, its `.blockmap`, `latest.yml` and `SHA256SUMS.txt`. |
| [`watch-upstream.yml`](.github/workflows/watch-upstream.yml) | Daily at 04:17 UTC, and manually | Looks up FreeHand's newest release. If no release here was built from it, it runs `release.yml`. If the patch no longer applies, or a test or the build fails, nothing is released, and one issue (label `upstream-build-failure`) is opened or updated with the log tails. |

Permissions are set per job: `contents: read` everywhere, `contents: write` only for publishing, and `issues: write` only for the failure report. Third-party actions are pinned to commit SHAs. Publishing uses the workflow's own `GITHUB_TOKEN`, with no other secrets.

## Build locally

Prerequisites: Windows 10 or 11 x64, Git for Windows, Node.js 22.12 or later, and [uv](https://docs.astral.sh/uv/). `-InstallMissing` installs them with winget.

```powershell
git clone https://github.com/saharben/freehand-windows.git
cd freehand-windows
powershell -ExecutionPolicy Bypass -File scripts\Build-FreehandWindows.ps1 -Ref v0.1.3 -InstallMissing
# -> %USERPROFILE%\freehand-win-build\release-artifacts\Freehand-Unofficial-Windows-0.1.3-win.0-x64-Setup.exe
```

Options:
- `-Version 0.1.3-win.5` sets the version.
- `-SkipTests` skips the tests.
- `-FullSuite` also runs upstream's whole suite.
- `-OutDir` / `-WorkDir` choose the folders.

To smoke-test the result on a throwaway machine, run `scripts\Test-Installer.ps1 -Installer <setup.exe>`.

## What the patch changes

`patches/freehand-windows-native.patch` applies to the upstream tag with `git apply`. In summary:
- **Platform layer:** a new `src/freehand/runtime/oscompat.py`. The bash tool, `!commands` and hooks use Git for Windows' `bash.exe`, found via `FREEHAND_BASH`, the registry, PATH or the standard install folders, and never WSL's `bash.exe`.
- **Process control:** `taskkill /T /F` tree kills stand in for `killpg`, and `CTRL_BREAK` for SIGTERM.
- **No console windows:** every background child process (git, bash, hooks, MCP servers, the Codex usage lookup, `npm`) starts with `CREATE_NO_WINDOW` and a hidden start-up window, so nothing flashes. The background server has a hidden console of its own, which its children inherit. Only what you work in, such as `$EDITOR` in the terminal, keeps its console.
- **Locks:** `msvcrt` byte-range locks stand in for `flock`.
- **Background server:** starts detached.
- **Encoding:** Python's UTF-8 mode is on.
- **Terminal:** ConPTY through `pywinpty`, in `src/freehand/terminals_win.py`.
- **Desktop:**
  - `freehand.exe` and `electron-builder.win.js` (its own appId and product name; NSIS x64; `publish` → this repository).
  - The updater reads this repository's releases.
  - `bundle-cli.py` freezes the CLI on Windows.
- **Tests:** `tests/test_windows_port.py`, `tests/test_windows_no_console.py` and `tests/desktop_updates_windows.js`.

macOS and Linux behaviour is unchanged. With the patch applied, upstream's suite on Linux has no new failures.

## Known limits

- The model's shell is MSYS2 bash. Windows paths look like `/c/...` inside it.
- Persistent MCP servers restart on every call, because Windows Python has no `AF_UNIX`.
- You can't paste a clipboard image in the terminal UI.
- The terminal colour theme can't detect the background colour.
- Nothing is code-signed. SmartScreen and some antivirus tools may flag the installer or the PyInstaller binary.

## Uninstall

1. Go to *Settings → Apps → Installed apps → Freehand (Unofficial Windows) → Uninstall*.
2. Your data stays behind. To remove it, delete `%USERPROFILE%\.freehand` and `%APPDATA%\Freehand (Unofficial Windows)`.

## License

[MIT](LICENSE). FreeHand is Copyright (c) Microsoft Corporation. The Windows port is Copyright (c) 2026 ADADP AI LTD. See also [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
