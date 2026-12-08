#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
//
// The version of the next Windows build of an upstream FreeHand tag:
//   v0.1.3        -> 0.1.3-win.<n>
//   v0.2.0-beta.1 -> 0.2.0-beta.1.win.<n>
// where <n> is one more than the highest n already released for that upstream version (1 for the first build).
// "win" sorts after alpha, beta, preview and rc, so a stable upstream's builds order after its prereleases'.
//
//   node scripts/next-version.js <upstream tag> [<existing release tag> ...]
//   node scripts/next-version.js --upstream-of <our release tag>
"use strict";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function windowsBase(upstreamTag) {
  const version = String(upstreamTag).replace(/^v/, "");
  const match = SEMVER.exec(version);
  if (!match) throw new Error(`Not a SemVer upstream tag: ${upstreamTag}`);
  return match[4] ? `${version}.win.` : `${version}-win.`;
}

function nextVersion(upstreamTag, existingTags = []) {
  const base = windowsBase(upstreamTag);
  let highest = 0;
  for (const tag of existingTags) {
    const version = String(tag).replace(/^v/, "");
    if (version.startsWith(base) && /^\d+$/.test(version.slice(base.length))) {
      highest = Math.max(highest, Number(version.slice(base.length)));
    }
  }
  return `${base}${highest + 1}`;
}

function upstreamOf(ourTag) {
  const match = /^v?(.+?)[.-]win\.\d+$/.exec(String(ourTag));
  return match ? `v${match[1]}` : null;
}

module.exports = { windowsBase, nextVersion, upstreamOf };

if (require.main === module) {
  const [first, ...rest] = process.argv.slice(2);
  if (first === "--upstream-of") {
    const upstream = upstreamOf(rest[0]);
    if (!upstream) process.exit(1);
    console.log(upstream);
  } else if (first) {
    console.log(nextVersion(first, rest.flatMap((value) => value.split(/\s+/)).filter(Boolean)));
  } else {
    console.error("usage: next-version.js <upstream tag> [existing tags...] | --upstream-of <tag>");
    process.exit(2);
  }
}
