#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
//
// Checks whatsnew/releases.json (the What's new window's notes, in English and Hebrew) against CHANGELOG.md: every
// release of the changelog has its entry, with the same date, nothing else is listed, each item has both languages, and
// a release based on a new upstream version carries upstream's changes. The build runs it with the version it builds.
//   node scripts/check-whatsnew.js [version]
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const KINDS = new Set(["security", "added", "changed", "fixed"]);

function changelogReleases(text) {
  return [...String(text).matchAll(/^## \[(\d+\.\d+\.\d+-win\.\d+)\] - (\d{4}-\d{2}-\d{2})\s*$/gm)].map((m) => ({ version: m[1], date: m[2] }));
}

function problems(changelog, data, version = "") {
  const found = [];
  const log = changelogReleases(changelog), listed = Array.isArray(data.releases) ? data.releases : [];
  const upstream = data.upstream && typeof data.upstream === "object" ? data.upstream : {};
  for (const r of log) {
    const entry = listed.find((x) => x.version === r.version);
    if (!entry) found.push(`${r.version} is in CHANGELOG.md but not in whatsnew/releases.json`);
    else if (entry.date !== r.date) found.push(`${r.version}: the date is ${entry.date}, CHANGELOG.md says ${r.date}`);
  }
  for (const x of listed) if (!log.some((r) => r.version === x.version)) found.push(`${x.version} is in whatsnew/releases.json but not in CHANGELOG.md`);
  if (listed[0] && log[0] && listed[0].version !== log[0].version) found.push(`the newest release is ${listed[0].version}, CHANGELOG.md's is ${log[0].version}`);
  if (version && !/-win\.0$/.test(version) && !listed.some((x) => x.version === version)) found.push(`the version being built, ${version}, has no notes`);
  const items = (what, list) => {
    if (!Array.isArray(list) || list.length === 0) { found.push(`${what}: no items`); return; }
    list.forEach((item, i) => {
      if (!KINDS.has(item.kind)) found.push(`${what} #${i + 1}: unknown kind ${item.kind}`);
      if (!item.en || !String(item.en).trim()) found.push(`${what} #${i + 1}: no English`);
      if (!item.he || !/[\u0590-\u05ff]/.test(item.he)) found.push(`${what} #${i + 1}: no Hebrew`);
    });
  };
  for (const x of listed) {
    if (!x.version.startsWith(`${x.base}-win.`)) found.push(`${x.version}: based on ${x.base}?`);
    items(x.version, x.items);
    if (x.baseIsNew) { if (!upstream[x.base]) found.push(`${x.version}: no notes of the original Freehand ${x.base}`); else items(`upstream ${x.base}`, upstream[x.base].items); }
  }
  return found;
}

function check(root, version = "") {
  const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
  const data = JSON.parse(fs.readFileSync(path.join(root, "whatsnew", "releases.json"), "utf8"));
  return problems(changelog, data, version);
}

module.exports = { problems, changelogReleases, check };
if (require.main === module) {
  const found = check(path.join(__dirname, ".."), process.argv[2] || "");
  if (found.length) { console.error(found.map((p) => `- ${p}`).join("\n")); process.exit(1); }
  console.log("whatsnew/releases.json matches CHANGELOG.md");
}
