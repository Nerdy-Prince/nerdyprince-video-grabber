// Smoke test: load the unpacked extension in a real Chrome and prove the
// service worker starts, the offscreen downloader works, and detection runs.

import { spawn } from "node:child_process";
import {
  ROOT,
  BASE_URL as BASE,
  PORTS,
  startFixtureServer,
  launch,
  findServiceWorker,
  openDriver,
  kill,
} from "./harness.mjs";

const FIXTURE_PORT = PORTS.fixture;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

let server;
let browser;

try {
  server = await startFixtureServer();
  browser = await launch();

  console.log(`browser: ${browser.browser}`);
  console.log(`exe: ${browser.exe}`);

  // --- service worker ------------------------------------------------------
  // Match the manifest name, not the URL: Chrome's own component extensions
  // ("Contextual Tasks") also expose a background.js service worker.
  const sw = await findServiceWorker(browser);
  check("our service worker target exists", !!sw, sw ? sw.url : "no service worker matched the extension name");

  if (sw) {
    const sessionId = sw.session;
    await browser.cdp.send("Runtime.enable", {}, sessionId);

    const swErrors = [];
    browser.cdp.on("Runtime.exceptionThrown", (p, sid) => {
      if (sid !== sessionId) return;
      swErrors.push(p.exceptionDetails?.text + " " + (p.exceptionDetails?.exception?.description || ""));
    });
    browser.cdp.on("Runtime.consoleAPICalled", (p, sid) => {
      if (sid !== sessionId) return;
      if (p.type === "error") swErrors.push((p.args || []).map((a) => a.value ?? a.description).join(" "));
    });

    // Let the module body finish (boot()).
    await new Promise((r) => setTimeout(r, 1500));

    const swEval = async (expr) => {
      const res = await browser.cdp.send(
        "Runtime.evaluate",
        { expression: expr, awaitPromise: true, returnByValue: true },
        sessionId
      );
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.text + " " + (res.exceptionDetails.exception?.description || ""));
      }
      return res.result?.value;
    };

    check("no service worker errors on boot", swErrors.length === 0, swErrors.slice(0, 3).join(" | "));

    const hasChrome = await swEval("typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.downloads");
    check("chrome.* APIs available to the SW", hasChrome === true);

    const offscreenOk = await swEval(`
      (async () => {
        const ctxs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
        return ctxs.length;
      })()
    `).catch((e) => `err: ${e.message}`);
    check("runtime.getContexts works", typeof offscreenOk === "number", `contexts=${offscreenOk}`);

    // Creating the offscreen document is what the first job does.
    const created = await swEval(`
      (async () => {
        try {
          await chrome.offscreen.createDocument({
            url: 'offscreen/offscreen.html',
            reasons: ['BLOBS'],
            justification: 'e2e smoke'
          });
        } catch (e) { if (!/already exists|single offscreen/i.test(String(e))) return 'ERR: ' + e; }
        await new Promise(r => setTimeout(r, 800));
        const ctxs = await chrome.runtime.getContexts({
          contextTypes: ['OFFSCREEN_DOCUMENT'],
          documentUrls: [chrome.runtime.getURL('offscreen/offscreen.html')]
        });
        return ctxs.length;
      })()
    `).catch((e) => `err: ${e.message}`);
    check("offscreen document can be created", created === 1, `contexts=${created}`);
  }

  // --- detection ------------------------------------------------------------
  // Driven from the panel, never the service worker: a sendMessage FROM the
  // worker is not delivered back to the worker, so GET_SCAN there would fail
  // with "Could not establish connection".
  const page = await browser.newPage(`${BASE}/pages/plain.html`);
  await page.goto(`${BASE}/pages/plain.html`);
  await new Promise((r) => setTimeout(r, 3000));

  const driver = await openDriver(browser);

  const tabId = await driver.evaluate(`
    const tabs = await chrome.tabs.query({});
    const t = tabs.find(t => (t.url || '').startsWith(${JSON.stringify(`${BASE}/pages/plain.html`)}));
    return t ? t.id : -1;
  `);
  check("the extension can see the test tab", tabId > 0, `tabId=${tabId}`);

  const scan = await driver.evaluate(`
    const r = await chrome.runtime.sendMessage({ type: 'GET_SCAN', tabId: ${tabId} });
    return r && r.items ? r.items.length : (r ? JSON.stringify(r).slice(0, 120) : 'no reply');
  `);
  // Detection is proven through chrome.storage.session, which is where the
  // worker puts it. The page's own globals are useless here: the content script
  // runs in an isolated world, so window.__npVideoGrabberLoaded is invisible.
  check("the content script detected media on the page", typeof scan === "number" && scan > 0, `${scan} items`);

  const variants = await driver.evaluate(`
    try {
      const r = await chrome.runtime.sendMessage({ type: 'OFFSCREEN_LIST_VARIANTS', url: '${BASE}/hls_ts/master.m3u8' });
      return r;
    } catch (e) { return { ok: false, error: String(e) }; }
  `);
  check(
    "the offscreen downloader resolves HLS variants",
    variants && variants.ok === true && (variants.variants || []).length >= 2,
    JSON.stringify(variants).slice(0, 220)
  );
  check(
    "the variant list is ordered high-to-low by bandwidth",
    Array.isArray(variants?.variants) &&
      variants.variants.length >= 2 &&
      variants.variants[0].bandwidth > variants.variants[1].bandwidth,
    variants?.variants ? variants.variants.map((v) => v.bandwidth).join(",") : ""
  );

  const pageErrors = page.consoleErrors.filter((e) => e.type === "error" || e.type === "exception");
  check("no page errors on the plain fixture page", pageErrors.length === 0, pageErrors.slice(0, 2).map((e) => e.text).join(" | "));
} finally {
  if (browser) await browser.close();
  if (server) kill(server);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed`);
process.exit(failed.length ? 1 : 0);
