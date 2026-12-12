// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
//
// node --test scripts/prepare-source.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { prepare, destination, checkRelPath, PrepError } = require("./prepare-source.js");

const SCRIPT = path.join(__dirname, "prepare-source.js");

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}

// A tiny "upstream" checkout with one tracked file, an overlay and a patch made against it
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prep-test-"));
  const src = path.join(root, "src");
  fs.mkdirSync(path.join(src, "pkg"), { recursive: true });
  fs.writeFileSync(path.join(src, "pkg", "main.py"), "print('upstream')\n");
  git(src, "init", "-q");
  git(src, "add", "-A");
  git(src, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
  fs.writeFileSync(path.join(src, "pkg", "main.py"), "print('patched')\n");
  const patch = path.join(root, "good.patch");
  fs.writeFileSync(patch, git(src, "diff"));
  git(src, "checkout", "--", ".");
  const overlay = path.join(root, "overlay");
  fs.mkdirSync(path.join(overlay, "pkg", "win"), { recursive: true });
  fs.writeFileSync(path.join(overlay, "pkg", "win", "extra.py"), "X = 1\r\nY = 2\n");   // mixed endings stay as they are
  return { root, src, patch, overlay };
}

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
}

test("a clean overlay and patch apply, bytes kept", () => {
  const f = fixture();
  const r = run(["--src", f.src, "--overlay", f.overlay, "--patch", f.patch, "--tree-digest"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /prepared-tree [0-9a-f]{40}/);
  assert.strictEqual(fs.readFileSync(path.join(f.src, "pkg", "main.py"), "utf8"), "print('patched')\n");
  assert.strictEqual(fs.readFileSync(path.join(f.src, "pkg", "win", "extra.py"), "utf8"), "X = 1\r\nY = 2\n");
});

test("an overlay file that collides with an upstream path fails and names it", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.overlay, "pkg", "main.py"), "print('overlay')\n");
  const r = run(["--src", f.src, "--overlay", f.overlay, "--patch", f.patch]);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /pkg\/main\.py already exists in the checkout/);
  assert.strictEqual(fs.readFileSync(path.join(f.src, "pkg", "main.py"), "utf8"), "print('upstream')\n");
  assert.ok(!fs.existsSync(path.join(f.src, "pkg", "win")), "nothing is copied when one file collides");
});

test("path traversal is refused", () => {
  const f = fixture();
  for (const rel of ["../escape.py", "pkg/../../escape.py", "/etc/passwd", "C:/x.py", "pkg\\..\\..\\x.py", ""]) {
    assert.throws(() => checkRelPath(rel), PrepError, rel);
    assert.throws(() => destination(f.src, rel), PrepError, rel);
  }
});

test("symlinks are refused, in the overlay and on the way in the checkout", (t) => {
  const f = fixture();
  const outside = path.join(f.root, "outside");
  fs.mkdirSync(outside);
  try { fs.symlinkSync(outside, path.join(f.overlay, "linked"), "dir"); } catch (e) { t.skip("cannot create symlinks here: " + e.code); return; }
  let r = run(["--src", f.src, "--overlay", f.overlay, "--patch", f.patch]);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /linked is a symlink/);
  fs.unlinkSync(path.join(f.overlay, "linked"));
  // a symlinked folder in the checkout must not carry an overlay file outside it
  fs.symlinkSync(outside, path.join(f.src, "via"), "dir");
  fs.mkdirSync(path.join(f.overlay, "via"));
  fs.writeFileSync(path.join(f.overlay, "via", "x.py"), "x\n");
  r = run(["--src", f.src, "--overlay", f.overlay, "--patch", f.patch]);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /goes through the symlink via/);
  assert.deepStrictEqual(fs.readdirSync(outside), []);
});

test("a patch that does not apply fails, naming the patch, the path and git's error", () => {
  const f = fixture();
  const bad = path.join(f.root, "bad.patch");
  fs.writeFileSync(bad, fs.readFileSync(f.patch, "utf8").replace("-print('upstream')", "-print('something else')"));
  const r = run(["--src", f.src, "--overlay", f.overlay, "--patch", bad]);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /bad\.patch does not apply cleanly \(git apply --check/);
  assert.match(r.stderr, /failed path\(s\): pkg\/main\.py/);
  assert.match(r.stderr, /git said:[\s\S]*error: patch failed: pkg\/main\.py:1/);
  assert.strictEqual(fs.readFileSync(path.join(f.src, "pkg", "main.py"), "utf8"), "print('upstream')\n");
});

test("whitespace damage is not tolerated", () => {
  const f = fixture();
  fs.writeFileSync(path.join(f.src, "pkg", "main.py"), "print('upstream')  \n");   // trailing spaces upstream
  assert.throws(() => prepare({ src: f.src, patch: f.patch, overlay: null, log: () => {} }), /does not apply cleanly/);
});
