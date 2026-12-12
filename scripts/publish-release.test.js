// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
//
// Runs scripts/publish-release.sh against a fake gh (tests/fake-gh/gh): nothing real is published.
//   node --test scripts/publish-release.test.js      (Linux; needs bash, jq and python3)
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const VERSION = "0.1.5-win.9";
const EXE = "Freehand-Unofficial-Windows-" + VERSION + "-x64-Setup.exe";
const skip = process.platform === "win32" ? "bash, jq and python3 are expected on Linux" : false;

function setup(existing) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "publish-test-"));
  const files = path.join(root, "release-files");
  const state = path.join(root, "gh-state");
  fs.mkdirSync(files); fs.mkdirSync(state);
  fs.writeFileSync(path.join(files, EXE), crypto.randomBytes(4096));
  fs.writeFileSync(path.join(files, EXE + ".blockmap"), crypto.randomBytes(512));
  fs.writeFileSync(path.join(files, "latest.yml"), "version: " + VERSION + "\npath: " + EXE + "\n");
  const sums = [EXE, EXE + ".blockmap", "latest.yml"].map((n) =>
    crypto.createHash("sha256").update(fs.readFileSync(path.join(files, n))).digest("hex") + "  " + n).join("\n") + "\n";
  fs.writeFileSync(path.join(files, "SHA256SUMS.txt"), sums);
  fs.writeFileSync(path.join(files, "BUILD-INFO.txt"), "upstream=v0.1.5\nversion=" + VERSION + "\nupstream_commit=50ffa88\n");
  const releases = [{ id: 1, tag_name: "v0.1.5-win.4", draft: false, latest: true, assets: [] }];
  if (existing) releases.push({ id: 2, tag_name: "v" + VERSION, draft: existing === "draft", assets: [] });
  fs.writeFileSync(path.join(state, "state.json"), JSON.stringify({ releases, next: 100 }));
  return { root, files, state };
}

function publish(t, env = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "publish-work-"));
  fs.copyFileSync(path.join(ROOT, "CHANGELOG.md"), path.join(work, "CHANGELOG.md"));
  const r = spawnSync("bash", [path.join(ROOT, "scripts", "publish-release.sh"), t.files], {
    cwd: work, encoding: "utf8",
    env: { ...process.env, PATH: path.join(ROOT, "tests", "fake-gh") + path.delimiter + process.env.PATH, FAKE_GH_STATE: t.state,
      VERSION, UPSTREAM_TAG: "v0.1.5", GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "abc123", GITHUB_STEP_SUMMARY: "", ...env },
  });
  const state = JSON.parse(fs.readFileSync(path.join(t.state, "state.json"), "utf8"));
  const calls = fs.existsSync(path.join(t.state, "calls.log")) ? fs.readFileSync(path.join(t.state, "calls.log"), "utf8") : "";
  return { ...r, state, calls, rel: state.releases.find((x) => x.tag_name === "v" + VERSION), notes: path.join(work, "notes.md") };
}

test("publishes only after every asset is verified, then marks it Latest", { skip }, () => {
  const r = publish(setup());
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.strictEqual(r.rel.draft, false);
  assert.strictEqual(r.rel.latest, true);
  assert.deepStrictEqual(r.rel.assets.map((a) => a.name).sort(), [EXE, EXE + ".blockmap", "SHA256SUMS.txt", "latest.yml"].sort());
  assert.match(r.calls, /release create v0\.1\.5-win\.9 -R o\/r --draft --target abc123/);
  assert.ok(r.calls.indexOf("-X PATCH") > r.calls.lastIndexOf("releases/assets/"), "published after the downloads");
  assert.strictEqual((r.stdout.match(/^verified /gm) || []).length, 4);
  const notes = fs.readFileSync(r.notes, "utf8");
  assert.match(notes, /\(upstream commit `50ffa88`\)/);
  assert.match(notes, new RegExp("- Installer: `" + EXE.replace(/\./g, "\\.")));
});

for (const [what, env, message] of [
  ["a corrupted upload", { FAKE_GH_CORRUPT: "latest.yml" }, /latest\.yml: GitHub's digest|latest\.yml: downloaded SHA-256/],
  ["a missing upload", { FAKE_GH_DROP: EXE + ".blockmap" }, /assets are not exactly/],
]) {
  test(what + " leaves a draft and fails", { skip }, () => {
    const r = publish(setup(), env);
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, message);
    assert.match(r.stderr, /left as a draft and not published/);
    assert.strictEqual(r.rel.draft, true);
    assert.ok(!r.calls.includes("-X PATCH"), "never published");
    assert.strictEqual(r.state.releases.find((x) => x.id === 1).latest, true, "Latest unchanged");
  });
}

for (const kind of ["published", "draft"]) {
  test("an existing " + kind + " release is never touched", { skip }, () => {
    const r = publish(setup(kind));
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /already exists/);
    assert.ok(!/release (create|upload)|PATCH/.test(r.calls), r.calls);
  });
}

test("a failed release lookup stops before anything is created", { skip }, () => {
  const r = publish(setup(), { FAKE_GH_FAIL_LIST: "1" });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /could not list the releases/);
  assert.ok(!/release create/.test(r.calls));
});
