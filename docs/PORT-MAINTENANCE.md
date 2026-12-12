# Port maintenance

<!-- SPDX-FileCopyrightText: 2026 ADADP AI LTD -->

## Layout

- `overlay/`: the files the Windows port adds to FreeHand, at their upstream-relative paths. Edit them like ordinary files. `.gitattributes` marks them `-text`, so git never changes their line endings.
- `patches/freehand-windows-integration.patch`: the port's edits to upstream's own files (37 files on v0.1.5). It is one patch, applied strictly.
- `scripts/prepare-source.js`: run on a clean upstream checkout. It copies the overlay, refusing to overwrite an existing path, symlinks, and paths that leave the checkout. It then runs `git apply --check` and `git apply`, with no `--reject`, `--3way` or whitespace relaxation. Any failure names the patch or file and quotes git. `--tree-digest` prints the prepared tree's git ID.

```sh
git -c core.autocrlf=false clone --depth 1 --branch v0.1.5 https://github.com/microsoft/FreeHand.git up
node scripts/prepare-source.js --src up --tree-digest   # overlay/ and the integration patch by default
node --test scripts/prepare-source.test.js
```

`Build-FreehandWindows.ps1` calls it. `-Patch` still picks the patch, and `-Overlay ""` applies a self-contained patch on its own.

## Changing the port

- **New file:** add it under `overlay/`.
- **Edit to an upstream file:** change it in a prepared checkout, then regenerate the patch from that checkout's tracked changes. The overlay files are untracked there, so `git diff` leaves them out:
  `git -c core.autocrlf=false -c core.abbrev=7 diff --no-color --no-ext-diff --binary > patches/freehand-windows-integration.patch`
- **New upstream tag:** if the patch no longer applies, the error names the file and hunk. If upstream adds a file with the same path as an overlay file, preparation stops with a collision.

## Parity proof (v0.1.5, December 2026)

Before the switch, the old monolith (`patches/freehand-windows-native.patch`, still in git history) and the new preparation ran on two separate fresh clones of `v0.1.5` (commit `50ffa8842478ff61982d1b2b543fe8486412566c`):

```sh
(cd old && git -c core.autocrlf=false apply --check ../monolith.patch && git -c core.autocrlf=false apply ../monolith.patch)
node scripts/prepare-source.js --src new --overlay overlay --patch patches/freehand-windows-integration.patch --tree-digest
# in each tree:
git -c core.autocrlf=false add -A && git write-tree
git ls-files -s | sha256sum
find . -path ./.git -prune -o -type f -printf '%m %p\n' | sort | sha256sum
find . -path ./.git -prune -o -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum
```

| Check | old (monolith) | new (overlay + integration patch) |
|---|---|---|
| `git write-tree` | `888b1e1b2cf321c2d4785a171c6393a429a54b44` | `888b1e1b2cf321c2d4785a171c6393a429a54b44` |
| `git ls-files -s` (modes, blobs, paths) | `d75e249c…db7e4c56` | `d75e249c…db7e4c56` |
| File modes and paths (390 files) | `5e81f345…7aa729f5` | `5e81f345…7aa729f5` |
| File contents | `6cf2b2fb…6649a668` | `6cf2b2fb…6649a668` |

`--tree-digest` also printed `888b1e1b…a54b44`. The integration patch is byte for byte the monolith's 37 sections for existing files. The 60 overlay files were copied from a tree with the monolith applied.
