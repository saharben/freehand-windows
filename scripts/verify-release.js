#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
//
// Checks a built release folder before it is published: latest.yml names this version and this installer, with its
// real size and SHA-512; the .blockmap is there; SHA256SUMS.txt matches every file.
//   node scripts/verify-release.js <folder> <version>
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function hash(file, algorithm, encoding) {
  return crypto.createHash(algorithm).update(fs.readFileSync(file)).digest(encoding);
}

function verify(folder, version) {
  const exe = `Freehand-Unofficial-Windows-${version}-x64-Setup.exe`;
  const need = [exe, `${exe}.blockmap`, "latest.yml", "SHA256SUMS.txt"];
  for (const name of need) {
    if (!fs.existsSync(path.join(folder, name)) || !fs.statSync(path.join(folder, name)).size) throw new Error(`Missing ${name}`);
  }
  const yml = fs.readFileSync(path.join(folder, "latest.yml"), "utf8");
  const field = (key) => (new RegExp(`^${key}: *'?([^'\\n]+)'?$`, "m").exec(yml) || [])[1];
  const sha512 = hash(path.join(folder, exe), "sha512", "base64");
  if (field("version") !== version) throw new Error(`latest.yml is for ${field("version")}, not ${version}`);
  if (field("path") !== exe) throw new Error(`latest.yml points at ${field("path")}`);
  if (field("sha512") !== sha512) throw new Error("latest.yml's SHA-512 does not match the installer");
  if (!yml.includes(`url: ${exe}`) || !yml.includes(`size: ${fs.statSync(path.join(folder, exe)).size}`)) {
    throw new Error("latest.yml's files entry does not match the installer");
  }
  const sums = fs.readFileSync(path.join(folder, "SHA256SUMS.txt"), "utf8").trim().split(/\r?\n/);
  const listed = new Map(sums.map((line) => { const [sum, name] = line.split(/\s+\*?/); return [name, sum]; }));
  for (const name of [exe, `${exe}.blockmap`, "latest.yml"]) {
    if (listed.get(name) !== hash(path.join(folder, name), "sha256", "hex")) throw new Error(`SHA256SUMS.txt is wrong for ${name}`);
  }
  return { exe, size: fs.statSync(path.join(folder, exe)).size, sha256: listed.get(exe) };
}

module.exports = { verify };
if (require.main === module) {
  const result = verify(process.argv[2], process.argv[3]);
  console.log(JSON.stringify(result));
}
