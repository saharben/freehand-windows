#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ADADP AI LTD
# SPDX-License-Identifier: MIT
#
# Publishes a verified release folder as the GitHub release v<version>, draft first:
#   1. refuses if any release (published or draft) already has the tag;
#   2. creates the release as a draft with the notes, then uploads exactly the four expected files;
#   3. reads the draft back and checks each asset's name, size and SHA-256 (re-downloaded) against the local file;
#   4. only then publishes it and marks it Latest.
# Any failure stops it; a draft that was created is left as a draft for inspection, and nothing is ever overwritten.
#   VERSION=0.1.5-win.5 UPSTREAM_TAG=v0.1.5 GITHUB_REPOSITORY=owner/repo GITHUB_SHA=<sha> scripts/publish-release.sh <folder>
set -euo pipefail

dir="${1:?usage: publish-release.sh <folder>}"
: "${VERSION:?}" "${UPSTREAM_TAG:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
repo="$GITHUB_REPOSITORY"
tag="v$VERSION"
exe="Freehand-Unofficial-Windows-$VERSION-x64-Setup.exe"
assets=("$exe" "$exe.blockmap" latest.yml SHA256SUMS.txt)
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
fail() { echo "::error::$*" >&2; exit 1; }

for name in "${assets[@]}"; do test -s "$dir/$name" || fail "missing or empty $dir/$name"; done

# Any release with this tag, draft or not. An API failure stops here rather than reading as "none".
existing=$(gh api --paginate "repos/$repo/releases?per_page=100" --jq ".[] | select(.tag_name == \"$tag\") | .id") ||
  fail "could not list the releases of $repo"
if [ -n "$existing" ]; then fail "Release $tag already exists (id $existing); nothing was changed"; fi

sha=$(awk -v f="$exe" '{ sub(/\r$/, "") } $2 == f || $2 == "*" f { print $1 }' "$dir/SHA256SUMS.txt")
test -n "$sha" || fail "no SHA-256 for $exe"
commit=$(sed -n 's/^upstream_commit=//p' "$dir/BUILD-INFO.txt" | tr -d '\r')
cat > notes.md <<NOTES
**Unofficial community build. Not affiliated with, sponsored or endorsed by Microsoft. FreeHand is Microsoft's project.**

Native Windows x64 build of [microsoft/FreeHand $UPSTREAM_TAG](https://github.com/microsoft/FreeHand/releases/tag/$UPSTREAM_TAG) (upstream commit \`$commit\`) with this repository's Windows port patch.

- Installer: \`$exe\`
- SHA-256: \`$sha\`
- Requires [Git for Windows](https://gitforwindows.org/).
- The installer is not code-signed: Windows SmartScreen shows "Windows protected your PC". Choose **More info**, then **Run anyway**.
- Installed copies offer this update from **Help → Check for Updates…** and shortly after starting; they ask before downloading and again before installing.
NOTES
# this version's entry in CHANGELOG.md, when it has one
changes=$(awk -v v="## [$VERSION]" 'index($0, v) == 1 { on = 1; next } on && /^## \[/ { exit } on' CHANGELOG.md 2>/dev/null || true)
if [ -n "${changes//[[:space:]]/}" ]; then printf '\n## Changes\n%s\n' "$changes" >> notes.md; fi

gh release create "$tag" -R "$repo" --draft --target "$GITHUB_SHA" \
  --title "Freehand (Unofficial Windows) $VERSION" --notes-file notes.md
id=$(gh api --paginate "repos/$repo/releases?per_page=100" --jq ".[] | select(.draft and .tag_name == \"$tag\") | .id")
[ "$(printf '%s\n' "$id" | grep -c .)" = 1 ] || fail "expected one draft $tag, found: ${id:-none}"
published=false
trap '[ "$?" = 0 ] || [ "$published" = true ] || echo "::error::Release $tag (id $id) was left as a draft and not published. Check it, then delete it before running again." >&2' EXIT
echo "Draft $tag created (id $id)"

paths=(); for name in "${assets[@]}"; do paths+=("$dir/$name"); done
gh release upload "$tag" -R "$repo" "${paths[@]}"

# Read the draft back: exactly the expected assets, each uploaded, with the local size and SHA-256
gh api "repos/$repo/releases/$id" > release.json
[ "$(jq -r .draft release.json)" = true ] || fail "release $id is no longer a draft"
[ "$(jq -r .tag_name release.json)" = "$tag" ] || fail "release $id has the tag $(jq -r .tag_name release.json), not $tag"
diff <(printf '%s\n' "${assets[@]}" | sort) <(jq -r '.assets[].name' release.json | sort) ||
  fail "the draft's assets are not exactly: ${assets[*]}"
mkdir -p verify-download
for name in "${assets[@]}"; do
  read -r aid size state digest < <(jq -r --arg n "$name" '.assets[] | select(.name == $n) | [.id, .size, .state, (.digest // "-")] | @tsv' release.json)
  want_size=$(stat -c %s "$dir/$name")
  want_sha=$(sha256sum "$dir/$name" | cut -d' ' -f1)
  [ "$state" = uploaded ] || fail "$name: state $state"
  [ "$size" = "$want_size" ] || fail "$name: uploaded size $size, local $want_size"
  if [ "$digest" != - ] && [ "$digest" != "sha256:$want_sha" ]; then fail "$name: GitHub's digest $digest, local sha256:$want_sha"; fi
  gh api -H "Accept: application/octet-stream" "repos/$repo/releases/assets/$aid" > "verify-download/$name"
  got_sha=$(sha256sum "verify-download/$name" | cut -d' ' -f1)
  [ "$got_sha" = "$want_sha" ] || fail "$name: downloaded SHA-256 $got_sha, local $want_sha"
  echo "verified $name ($size bytes, sha256 $want_sha)"
done

# Publish and mark Latest, then check that GitHub agrees
[ "$(gh api -X PATCH "repos/$repo/releases/$id" -F draft=false -f make_latest=true --jq .draft)" = false ] ||
  fail "publishing release $id did not take"
published=true
latest=$(gh api "repos/$repo/releases/latest" --jq .tag_name)
[ "$latest" = "$tag" ] || fail "published $tag, but the latest release is $latest"
echo "Published [$tag](https://github.com/$repo/releases/tag/$tag)" >> "$summary"
echo "Published $tag"
