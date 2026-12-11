// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
// Hebrew in the installed desktop app, driven through the DevTools protocol (the app runs with --remote-debugging-port):
// the page is switched to Hebrew and must read right to left (dir=rtl, the sidebar on the right, code left to right), the
// shell must record it (that is what rebuilds the menus), the manual viewer must open in the page's dark theme with no
// light first and show the Hebrew manual right to left with its diagrams drawn and its code left to right, and the About
// window must open in Hebrew, right to left, and close with Esc and with Close. Then the two themes the Windows build adds
// (CAB Parchment, Omarchy) are put on the page and the windows. Saves pictures when SMOKE_SHOTS is set.
//   node scripts/smoke-hebrew-ui.js <debugging port> <state.json of the desktop app>
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const [port, statePath] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (what, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`); if (!ok) failures += 1; };
async function target(match, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && match(t));
      if (page) return page;
    } catch { /* not listening yet */ }
    if (i + 1 < tries) await sleep(1000);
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
// a call into a window that closes itself may never be answered: wait a little, then go on
const quick = (promise, ms = 2000) => Promise.race([Promise.resolve(promise).catch(() => {}), sleep(ms)]);
setTimeout(() => { console.error("FAIL: the Hebrew UI smoke test took more than 5 minutes"); process.exit(1); }, 300000);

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
  await page.evaluate(`localStorage.setItem("freehand.appearance", JSON.stringify({ language: "he", font: "system", size: 14, density: "comfortable" })); void location.reload(); 1`).catch(() => {});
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

  // right to left: dir on <html>, the sidebar on the right, and code still left to right
  const rtl = await page.evaluate(`(() => { const side = document.getElementById("side").getBoundingClientRect();
    const pre = document.createElement("pre"); pre.innerHTML = "<code>npm run build</code>";
    const say = document.createElement("div"); say.className = "say"; say.append(pre); document.getElementById("log").append(say);
    const code = getComputedStyle(pre).direction; say.remove();
    return { dir: document.documentElement.dir, sideRight: side.left > innerWidth / 2, code,
      input: getComputedStyle(document.getElementById("input")).unicodeBidi }; })()`);
  check("the page reads right to left (dir=rtl, the sidebar on the right)", rtl.dir === "rtl" && rtl.sideRight, JSON.stringify(rtl));
  check("code stays left to right, and the message box follows what is typed", rtl.code === "ltr" && rtl.input === "plaintext", JSON.stringify(rtl));
  await page.evaluate(`void openSettings("appearance"); 1`);
  await sleep(1500);
  const themes = await page.evaluate(`[...document.querySelectorAll("dialog.settings select option")].map((o) => o.value)`);
  check("Settings -> Appearance offers CAB Parchment and Omarchy", themes.includes("cab-parchment") && themes.includes("omarchy"), themes.join(","));
  await shot(page, "hebrew-settings.png");
  await page.evaluate(`document.querySelector("dialog.settings")?.close(); 1`);
  const setTheme = (name) => page.evaluate(`api("/api/settings", { key: "web_theme", value: ${JSON.stringify(name)} }).then(() => { applyTheme(${JSON.stringify(name)}); return document.documentElement.dataset.palette || document.documentElement.dataset.theme; })`);
  await setTheme("dark");

  // the manual: a new viewer, so it is made the way Help -> Freehand Manual makes it (in the theme, before its first paint)
  const open = await target((t) => /viewer\.html/.test(t.url), 1);
  if (open) { const old = await connect(open.webSocketDebuggerUrl); await quick(old.evaluate("window.close(); 1")); old.close(); await sleep(1500); }
  await page.evaluate("void window.freehandDesktop.openManual()");
  let viewer = await target((t) => /viewer\.html/.test(t.url));
  check("the manual window is open", Boolean(viewer));
  if (viewer) {
    const view = await connect(viewer.webSocketDebuggerUrl);
    let svgs = 0, errors = 0, total = 0;
    for (let i = 0; i < 60 && (total === 0 || svgs + errors < total); i++) {
      await sleep(1000);
      [svgs, errors, total] = await view.evaluate(`[document.querySelectorAll("div.mermaid svg").length, document.querySelectorAll(".diagram-error").length, document.querySelectorAll("div.mermaid").length]`);
    }
    const facts = await view.evaluate(`({ lang: document.documentElement.lang, dir: document.getElementById("doc").dir,
      htmlDir: document.documentElement.dir, query: location.search, theme: document.documentElement.dataset.theme,
      background: getComputedStyle(document.body).backgroundColor,
      h1: document.querySelector("main h1")?.textContent || "", toc: document.querySelectorAll("#toc a").length,
      preDir: getComputedStyle(document.querySelector("main code")).direction,
      diagramDir: getComputedStyle(document.querySelector("div.mermaid")).direction,
      tocTitle: document.querySelector(".toc-title").textContent, scripts: document.querySelectorAll("main script, main iframe").length })`);
    check("the Hebrew manual is shown (lang=he, right to left)", facts.lang === "he" && facts.dir === "rtl" && facts.htmlDir === "rtl" && new RegExp(HEBREW.slice(1, -1)).test(facts.h1), JSON.stringify(facts));
    check("the manual was opened dark, before its first paint (theme in its address, dark background)",
      /theme=dark/.test(facts.query) && /dir=rtl/.test(facts.query) && facts.theme === "dark" && facts.background === "rgb(15, 15, 17)", `${facts.query} ${facts.background}`);
    check("code and diagrams stay left to right", facts.preDir === "ltr" && facts.diagramDir === "ltr", `${facts.preDir}, ${facts.diagramDir}`);
    check("every Mermaid diagram of the Hebrew manual was drawn", total >= 5 && svgs === total && errors === 0, `${svgs}/${total}`);
    check("the Contents list and nothing active", facts.toc >= 10 && facts.scripts === 0, String(facts.toc));
    await shot(view, "hebrew-manual-top.png");
    await view.evaluate(`document.querySelector("div.mermaid").scrollIntoView({ block: "center" })`);
    await sleep(700);
    await shot(view, "hebrew-manual-diagram.png");
    await quick(view.evaluate("window.close(); 1"));
    view.close();
    await sleep(1000);
  }

  // About: its own window, in Hebrew, right to left, in the page's theme; Esc closes it
  const about = async (name, closeWith) => {
    check("the page can open About", await page.evaluate("typeof window.freehandDesktop.openAbout") === "function");
    await page.evaluate("void window.freehandDesktop.openAbout()");
    const found = await target((t) => /about\.html/.test(t.url));
    check(`the About window opened (${name})`, Boolean(found));
    if (!found) return null;
    const win = await connect(found.webSocketDebuggerUrl);
    await sleep(1200);
    const facts = await quick(win.evaluate(`({ dir: document.documentElement.dir, lang: document.documentElement.lang, query: location.search,
      text: document.body.innerText, background: getComputedStyle(document.body).backgroundColor,
      fits: document.documentElement.scrollHeight <= innerHeight + 1 })`), 8000) || {};
    console.log(`  ${name}: ${JSON.stringify(facts).slice(0, 200)}`);
    await quick(shot(win, `${name}.png`), 8000);
    if (closeWith === "Escape") {
      await quick(win.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }));
      await quick(win.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }), 500);
    } else await quick(win.evaluate(`document.getElementById("close").click(); 1`));
    win.close();
    let gone = false;
    for (let i = 0; i < 10 && !gone; i++) { await sleep(500); gone = !(await target((t) => /about\.html/.test(t.url), 1)); }
    check(`About closes with ${closeWith}`, gone);
    return facts;
  };
  const aboutHe = await about("hebrew-about-window", "Escape");
  if (aboutHe) {
    check("About is in Hebrew, right to left, with the version, the upstream and ADADP AI LTD",
      aboutHe.dir === "rtl" && aboutHe.lang === "he" && /אודות|גרסה/.test(aboutHe.text) && /-win\.\d+/.test(aboutHe.text)
        && /microsoft\/FreeHand v/.test(aboutHe.text) && /ADADP AI LTD/.test(aboutHe.text), JSON.stringify(aboutHe).slice(0, 300));
    check("About opened in the page's dark theme and fits its window", aboutHe.background === "rgb(15, 15, 17)" && aboutHe.fits, `${aboutHe.background} ${aboutHe.fits}`);
  }

  // the two themes the Windows build adds, on the page
  for (const [name, background] of [["cab-parchment", "rgb(238, 229, 213)"], ["omarchy", "rgb(26, 27, 38)"]]) {
    const now = await setTheme(name);
    await sleep(800);
    const bg = await page.evaluate(`getComputedStyle(document.body).backgroundColor`);
    check(`the ${name} theme is on the page`, now === name && bg === background, `${now} ${bg}`);
    await shot(page, `theme-${name}.png`);
    await page.evaluate(`void openSettings("appearance"); 1`);
    await sleep(1200);
    await shot(page, `theme-${name}-settings.png`);
    await page.evaluate(`document.querySelector("dialog.settings")?.close(); 1`);
  }
  // About in English, in CAB Parchment; Close closes it
  await setTheme("cab-parchment");
  await page.evaluate(`localStorage.setItem("freehand.appearance", JSON.stringify({ language: "en", font: "system", size: 14, density: "comfortable" })); void location.reload(); 1`).catch(() => {});
  page.close();
  await sleep(3000);
  page = await connect((await target((t) => /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url))).webSocketDebuggerUrl);
  for (let i = 0; i < 20 && (await page.evaluate("document.documentElement.lang")) !== "en"; i++) await sleep(500);
  await sleep(1500);
  check("back in English, the page reads left to right", await page.evaluate("document.documentElement.dir") === "ltr");
  const aboutEn = await about("about-en", "Close");
  if (aboutEn) {
    check("About in English, left to right, in CAB Parchment", aboutEn.dir === "ltr" && /About Freehand|Version/.test(aboutEn.text)
      && /ADADP AI LTD/.test(aboutEn.text) && aboutEn.background === "rgb(238, 229, 213)", `${aboutEn.dir} ${aboutEn.background}`);
  }
  await setTheme("omarchy");
  await sleep(800);
  await shot(page, "theme-omarchy-en.png");
  await setTheme("dark");
  // Hebrew again, for the pictures of the native menu bar that Test-Installer.ps1 takes next
  await page.evaluate(`localStorage.setItem("freehand.appearance", JSON.stringify({ language: "he", font: "system", size: 14, density: "comfortable" })); void location.reload(); 1`).catch(() => {});
  page.close();
  await sleep(3000);
  page = await connect((await target((t) => /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url))).webSocketDebuggerUrl);
  for (let i = 0; i < 20 && (await page.evaluate("document.documentElement.lang")) !== "he"; i++) await sleep(500);
  page.close();
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error.stack || error.message); process.exit(1); });
