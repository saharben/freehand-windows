// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { nextVersion, upstreamOf } = require("./next-version");

test("first and later builds of one upstream version", () => {
  assert.equal(nextVersion("v0.1.3"), "0.1.3-win.1");
  assert.equal(nextVersion("v0.1.3", ["v0.1.3-win.1", "v0.1.3-win.9", "v0.1.30-win.4", "v0.1.2-win.5"]), "0.1.3-win.10");
  assert.equal(nextVersion("v0.2.0-beta.1", ["v0.2.0-beta.1.win.2"]), "0.2.0-beta.1.win.3");
  assert.throws(() => nextVersion("release-7"));
});

test("our tags name their upstream", () => {
  assert.equal(upstreamOf("v0.1.3-win.4"), "v0.1.3");
  assert.equal(upstreamOf("v0.2.0-beta.1.win.2"), "v0.2.0-beta.1");
  assert.equal(upstreamOf("v0.1.3"), null);
});
