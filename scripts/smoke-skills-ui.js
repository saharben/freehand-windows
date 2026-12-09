// SPDX-FileCopyrightText: 2026 ADADP AI LTD
// SPDX-License-Identifier: MIT
// Smoke test for Settings -> Skills in the installed desktop app, driven through the DevTools protocol (the app is
// started with --remote-debugging-port). It opens Settings -> Skills, clicks Import… and Install… -> Choose a .zip…,
// and answers the file chooser Chromium opens with a .zip, the way a person picks the file. Then it installs the
// skill from the preview. Exits 1 when a check fails.
//   node scripts/smoke-skills-ui.js <debugging port> <skill .zip> <FREEHAND_HOME>
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const [port, zipPath, home] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(what, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures += 1;
}

async function pageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url));
      if (page) return page;
    } catch { /* not listening yet */ }
    await sleep(1000);
  }
  throw new Error("the app's page did not appear on the debugging port");
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = []; }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const cdp = new Cdp(ws);
    ws.onmessage = (event) => {
      const m = JSON.parse(event.data);
      if (m.id && cdp.pending.has(m.id)) {
        const { resolve, reject } = cdp.pending.get(m.id);
        cdp.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
      } else if (m.method) cdp.listeners.forEach((l) => l(m));
    };
    return cdp;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  // the next file chooser Chromium opens, answered with *file* (a real path on this computer)
  nextFileChooser(file) {
    return new Promise((resolve) => {
      const listener = async (m) => {
        if (m.method !== "Page.fileChooserOpened") return;
        this.listeners = this.listeners.filter((l) => l !== listener);
        try {
          await this.send("DOM.setFileInputFiles", { files: [file], backendNodeId: m.params.backendNodeId });
          resolve(true);
        } catch (e) { resolve(`could not set the file: ${e.message}`); }
      };
      this.listeners.push(listener);
    });
  }
}

// a click on the visible button with this text, as a user click (it opens file choosers)
async function clickButton(cdp, label, within = "dialog.settings") {
  const found = await cdp.eval(`(() => {
    const root = document.querySelector(${JSON.stringify(within)}) || document;
    const b = [...root.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)}
      && x.checkVisibility());
    if (!b) return null;
    b.scrollIntoView({ block: "center" });
    const r = b.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
  if (!found) throw new Error(`no visible button "${label}"`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp.send("Input.dispatchMouseEvent", { type, x: found[0], y: found[1], button: "left", clickCount: 1 });
  }
}

async function openSkills(cdp) {
  await cdp.eval(`document.querySelector("dialog.settings[open] .settings-close")?.click()`);
  await sleep(500);
  await cdp.eval(`void openSettings("skills")`);
  await sleep(2500);
}

async function shot(cdp, name) {
  const dir = process.env.SMOKE_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const r = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(dir, name), Buffer.from(r.data, "base64"));
}

const panelState = (cdp) => cdp.eval(`(() => {
  const sheet = document.querySelector(".skill-editor");
  const installer = document.querySelector(".skill-installer");
  return { editor: Boolean(sheet && !sheet.hidden), name: sheet?.querySelector("input")?.value || "",
    text: (sheet?.querySelector("textarea")?.value || "").slice(0, 8),
    installer: Boolean(installer && !installer.hidden), preview: installer?.innerText || "",
    notices: [...document.querySelectorAll("body *")].filter((n) => n.checkVisibility() && /is not a (UTF-8 )?text file/
      .test(n.textContent) && n.children.length < 4).map((n) => n.textContent.trim()).slice(0, 1) };
})()`);

async function chooseThrough(cdp, cdpChooserFile, button, within) {
  const chooser = cdp.nextFileChooser(cdpChooserFile);
  await clickButton(cdp, button, within);
  const opened = await Promise.race([chooser, sleep(15000).then(() => "no file chooser opened")]);
  return opened;
}

(async () => {
  const target = await pageTarget();
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true });
  const version = await cdp.eval(`navigator.userAgent.match(/Electron\\/[\\d.]+/)?.[0] || "browser"`);
  console.log(`Driving the app's page (${version})`);
  const zip = path.resolve(zipPath);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fh-skill-import-"));
  const binary = path.join(tmp, "photo.md");
  fs.writeFileSync(binary, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]));
  const skillName = process.env.SMOKE_SKILL_NAME || "android-kotlin";
  const installed = path.join(home, "skills", skillName);
  fs.rmSync(installed, { recursive: true, force: true });

  // Import… with the .zip
  await openSkills(cdp);
  const accept = await cdp.eval(`document.querySelector('input[aria-label="Import SKILL.md"]')?.accept || ""`);
  check("Import… offers Markdown files", accept === ".md,text/markdown", accept);
  let opened = await chooseThrough(cdp, zip, "Import…");
  check("Import… opens a file chooser", opened === true, opened === true ? "" : String(opened));
  await sleep(3000);
  let s = await panelState(cdp);
  check("Import… with a .zip shows the installer's preview, not the editor",
    s.installer && s.preview.includes(skillName) && !s.editor, `installer=${s.installer} editor=${s.editor}`);
  await shot(cdp, "skills-import-zip.png");

  // Import… with a binary file
  await openSkills(cdp);
  opened = await chooseThrough(cdp, binary, "Import…");
  await sleep(2500);
  s = await panelState(cdp);
  check("Import… with a binary file is refused with a message", !s.editor && s.notices.length > 0, s.notices[0] || "");
  await shot(cdp, "skills-import-binary.png");

  // Install… -> Choose a .zip… -> Install
  await openSkills(cdp);
  await clickButton(cdp, "Install…");
  await sleep(800);
  opened = await chooseThrough(cdp, zip, "Choose a .zip…", ".skill-installer");
  check("Install… -> Choose a .zip… opens a file chooser", opened === true, opened === true ? "" : String(opened));
  await sleep(3000);
  s = await panelState(cdp);
  check("the preview lists the skill", s.preview.includes(skillName));
  await shot(cdp, "skills-install-preview.png");
  await clickButton(cdp, "Install", ".skill-installer");
  await sleep(3000);
  const files = fs.existsSync(installed) ? fs.readdirSync(installed, { recursive: true }).map(String) : [];
  check("Install puts the whole skill folder in place", files.includes("SKILL.md") && files.length > 1,
    `${installed}: ${files.length} files`);
  await shot(cdp, "skills-installed.png");
  cdp.ws.close();
  console.log(failures ? `${failures} check(s) failed.` : "Skills UI smoke test passed.");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(`Skills UI smoke test error: ${e.message}`); process.exit(1); });
