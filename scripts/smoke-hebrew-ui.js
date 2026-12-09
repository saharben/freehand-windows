// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
// Hebrew in the installed desktop app, driven through the DevTools protocol (the app runs with --remote-debugging-port):
// the page is switched to Hebrew, the shell must record it (that is what rebuilds the menus), the manual viewer must show the
// Hebrew manual right to left with its diagrams drawn and its code left to right. Saves pictures when SMOKE_SHOTS is set.
//   node scripts/smoke-hebrew-ui.js <debugging port> <state.json of the desktop app>
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const [port, statePath] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (what, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`); if (!ok) failures += 1; };
async function target(match) {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && match(t));
      if (page) return page;
    } catch { /* not listening yet */ }
    await sleep(1000);
  }
  return null;
}
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0; const pending = new Map();
  ws.onmessage = (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message)); else resolve(m.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { send, evaluate, close: () => ws.close() };
}
async function shot(client, name) {
  if (!process.env.SMOKE_SHOTS) return;
  fs.mkdirSync(process.env.SMOKE_SHOTS, { recursive: true });
  const data = await client.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(process.env.SMOKE_SHOTS, name), Buffer.from(data.data, "base64"));
}
const HEBREW = "/[\\u0590-\\u05ff]/";

(async () => {
  const main = await target((t) => /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url));
  if (!main) { check("the app's page appeared", false); process.exit(1); }
  let page = await connect(main.webSocketDebuggerUrl);
  await page.evaluate(`localStorage.setItem("freehand.appearance", JSON.stringify({ language: "he", font: "system", size: 14, density: "comfortable" })); void location.reload(); 1`);
  page.close();
  await sleep(3000);
  const again = await target((t) => /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url));
  page = await connect(again.webSocketDebuggerUrl);
  let lang = "";
  for (let i = 0; i < 30 && lang !== "he"; i++) { await sleep(1000); lang = await page.evaluate("document.documentElement.lang"); }
  check("the page is in Hebrew", lang === "he", lang);
  await sleep(1500);
  const text = await page.evaluate(`document.body.innerText`);
  check("the page shows Hebrew text", new RegExp(HEBREW.slice(1, -1)).test(text), text.slice(0, 60).replace(/\n/g, " | "));
  await shot(page, "hebrew-app.png");
  // the shell is told the language through freehandDesktop.setLanguage: it keeps it in state.json and rebuilds its menus
  let saved = "";
  for (let i = 0; i < 15 && saved !== "he"; i++) {
    try { saved = JSON.parse(fs.readFileSync(statePath, "utf8")).language || ""; } catch { /* not written yet */ }
    if (saved !== "he") await sleep(1000);
  }
  check("the shell recorded the language (its menus follow it)", saved === "he", saved);
  check("setLanguage is exposed to the page", await page.evaluate("typeof window.freehandDesktop.setLanguage") === "function");

  // the manual: an open viewer reads its language again when it is reloaded; otherwise open it
  await page.evaluate("void window.freehandDesktop.openManual()");
  let viewer = await target((t) => /viewer\.html/.test(t.url));
  check("the manual window is open", Boolean(viewer));
  if (viewer) {
    let view = await connect(viewer.webSocketDebuggerUrl);
    await view.evaluate("void location.reload(); 1");
    view.close();
    await sleep(3000);
    viewer = await target((t) => /viewer\.html/.test(t.url));
    view = await connect(viewer.webSocketDebuggerUrl);
    let svgs = 0, errors = 0, total = 0;
    for (let i = 0; i < 60 && (total === 0 || svgs + errors < total); i++) {
      await sleep(1000);
      [svgs, errors, total] = await view.evaluate(`[document.querySelectorAll("div.mermaid svg").length, document.querySelectorAll(".diagram-error").length, document.querySelectorAll("div.mermaid").length]`);
    }
    const facts = await view.evaluate(`({ lang: document.documentElement.lang, dir: document.getElementById("doc").dir,
      h1: document.querySelector("main h1")?.textContent || "", toc: document.querySelectorAll("#toc a").length,
      preDir: getComputedStyle(document.querySelector("main pre")).direction,
      diagramDir: getComputedStyle(document.querySelector("div.mermaid")).direction,
      tocTitle: document.querySelector(".toc-title").textContent, scripts: document.querySelectorAll("main script, main iframe").length })`);
    check("the Hebrew manual is shown (lang=he, right to left)", facts.lang === "he" && facts.dir === "rtl" && new RegExp(HEBREW.slice(1, -1)).test(facts.h1), JSON.stringify(facts));
    check("code blocks and diagrams stay left to right", facts.preDir === "ltr" && facts.diagramDir === "ltr", `${facts.preDir}, ${facts.diagramDir}`);
    check("every Mermaid diagram of the Hebrew manual was drawn", total >= 5 && svgs === total && errors === 0, `${svgs}/${total}`);
    check("the Contents list and nothing active", facts.toc >= 10 && facts.scripts === 0, String(facts.toc));
    await shot(view, "hebrew-manual-top.png");
    await view.evaluate(`document.querySelector("div.mermaid").scrollIntoView({ block: "center" })`);
    await sleep(700);
    await shot(view, "hebrew-manual-diagram.png");
    view.close();
  }
  page.close();
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error.stack || error.message); process.exit(1); });
