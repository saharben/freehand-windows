// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
// Smoke test of `freehand acp` in the installed app: the CLI is started the way an editor starts it (stdin, stdout and
// stderr are pipes, no console window), then initialize and session/new are answered, and closing stdin stops it.
//   node scripts/smoke-acp.js <freehand.exe> <FREEHAND_HOME> <work folder>
"use strict";
const { spawn } = require("node:child_process");
const [exe, home, work] = process.argv.slice(2);
let failures = 0;
const check = (what, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`); if (!ok) failures += 1; };

const child = spawn(exe, ["acp"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, FREEHAND_HOME: home } });
let err = "", buffer = "";
const waiting = new Map();
child.stderr.on("data", (d) => { err += d; });
child.stdout.on("data", (d) => {
  buffer += d;
  let i;
  while ((i = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
    try { const m = JSON.parse(line); if (m.id !== undefined && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } }
    catch { check("stdout carries only JSON-RPC lines", false, line.slice(0, 80)); }
  }
});
const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
let n = 0;
function ask(method, params) {
  const id = ++n;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no reply to ${method} in 60 s\n${err}`)), 60000);
    waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

(async () => {
  const hello = await ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
  check("initialize answers with protocol 1", hello.result && hello.result.protocolVersion === 1, JSON.stringify(hello.result || hello.error).slice(0, 120));
  check("the agent can load sessions", Boolean(hello.result && hello.result.agentCapabilities && hello.result.agentCapabilities.loadSession));
  const made = await ask("session/new", { cwd: work, mcpServers: [] });
  check("session/new returns a session id", Boolean(made.result && made.result.sessionId), JSON.stringify(made.result || made.error).slice(0, 120));
  const bad = await ask("session/prompt", { sessionId: "no-such-session", prompt: [{ type: "text", text: "x" }] });
  check("an unknown session is refused with a JSON-RPC error", Boolean(bad.error), JSON.stringify(bad.error || bad.result).slice(0, 120));
  child.stdin.end();
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("timeout"), 20000))]);
  check("closing stdin stops it with exit code 0", code === 0, String(code));
  check("no traceback on stderr", !/Traceback/.test(err), err.slice(0, 200));
  if (code === "timeout") child.kill();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e.message); child.kill(); process.exit(1); });
