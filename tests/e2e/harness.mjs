// ---------------------------------------------------------------------------
// Shared plumbing for the browser acceptance tests.
//
// Three facts about MV3 make naive CDP tests wrong, and each has burned a run:
//
//  1. Content scripts run in an ISOLATED world. `window.__npMagpieLoaded`
//     is set in that world and is invisible to `Runtime.evaluate` from the page.
//     Verify detection through chrome.storage.session instead.
//
//  2. Chrome ships component extensions that also expose a `background.js`
//     service worker ("Contextual Tasks"). Finding "a service worker" is not
//     finding ours; match chrome.runtime.getManifest().name.
//
//  3. The extension's pages are same-origin with each other but NOT with the
//     test page, so the panel must be driven from its own target.
// ---------------------------------------------------------------------------

import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { launchWithExtension, fetchJson, Page } from "./cdp.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const EXT_NAME = "Magpie — Video & Stream Grabber";

export const PORTS = {
  fixture: 8333,
  browser: 8222,
};

export const BASE_URL = `http://127.0.0.1:${PORTS.fixture}`;

/** Wait until the fixture server answers, or throw. */
async function waitForServer(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/manifest.json`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`fixture server on :${port} never came up`);
}

/** Is something already serving fixtures on this port? */
async function fixtureUp(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/__stats`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Start the fixture server as a child process. Returns the ChildProcess. */
export async function startFixtureServer(port = PORTS.fixture) {
  if (await fixtureUp(port)) {
    // `waitForServer` below cannot tell a leftover server apart from the one we
    // are about to start, and a leftover has already served its once-only 503
    // and 403 — the flaky/expired fixtures would silently stop testing
    // anything. Give a previous run's server a moment to exit, then refuse.
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && (await fixtureUp(port))) {
      await new Promise((r) => setTimeout(r, 250));
    }
    if (await fixtureUp(port)) {
      throw new Error(
        `the fixture port ${port} is already serving: a fixture server from an earlier run is ` +
          `still alive, and its once-only failure counters are spent. Close it and run again.`
      );
    }
  }
  const proc = spawn(
    process.execPath,
    [path.join(ROOT, "tests", "fixture-server.mjs"), "--port", String(port)],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  proc.stderr.on("data", (d) => process.stderr.write(`[fixture] ${d}`));
  await waitForServer(port);
  return proc;
}

/** Clear the server's once-only counters and request log. */
export async function resetServer(port = PORTS.fixture) {
  await fetch(`http://127.0.0.1:${port}/__reset`);
}

/** How many times each path was requested since the last reset. */
export async function serverStats(port = PORTS.fixture) {
  const res = await fetch(`http://127.0.0.1:${port}/__stats`);
  return await res.json();
}

/** Launch the e2e browser with the unpacked extension loaded. */
export async function launch(port = PORTS.browser) {
  return await launchWithExtension({ extensionDir: ROOT, port });
}

/**
 * Stop and relaunch the browser on the SAME profile.
 *
 * The brief's "reload the extension mid-download" case needs the extension to
 * stop with a job in flight and start again with its storage intact. Chrome for
 * Testing 155 cannot do that through `chrome.runtime.reload()`: after that call
 * the browser keeps running but stops serving its DevTools endpoint for good
 * (measured: 60 consecutive seconds of timeouts, no target ever reachable
 * again), so the rest of the job's behaviour cannot be observed. A real
 * restart reaches exactly the same extension code — the offscreen document and
 * the service worker die, and boot() + reconcileJobs() run on the way back up —
 * while keeping the browser driveable. The one thing it does not reproduce is
 * the extension's own id staying the same, so the caller passes the old id in
 * for the check that the panel still opens.
 */
export async function restartBrowser(browser) {
  // keepProfile is the whole point: deleting it would make this a fresh
  // install and there would be no saved job to recover.
  await browser.close({ keepProfile: true });
  return await launchWithExtension({
    extensionDir: ROOT,
    port: PORTS.browser,
    userDataDir: browser.profile,
    allowProfileReuse: true,
  });
}

/**
 * Attach to our extension's service worker, retrying until it registers.
 * Returns `{ session, targetId }`, or null if it never appears.
 */
export async function findServiceWorker(browser, { port = PORTS.browser, timeoutMs = 15000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let targets = [];
    try {
      targets = await fetchJson(`http://127.0.0.1:${port}/json/list`, 3, 200);
    } catch {
      /* browser still starting */
    }
    for (const t of targets.filter((t) => t.type === "service_worker")) {
      let sessionId;
      try {
        ({ sessionId } = await browser.cdp.send("Target.attachToTarget", { targetId: t.id, flatten: true }));
        await browser.cdp.send("Runtime.enable", {}, sessionId);
        const res = await browser.cdp.send(
          "Runtime.evaluate",
          { expression: "chrome.runtime.getManifest().name", returnByValue: true },
          sessionId
        );
        if (res?.result?.value === EXT_NAME) return { session: sessionId, targetId: t.id, url: t.url };
      } catch {
        /* target vanished; try the next one */
      }
      if (sessionId) await browser.cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

/**
 * The id of OUR extension.
 *
 * Read from the service worker that matches EXT_NAME, never from an arbitrary
 * chrome-extension:// target: Chrome's own component extensions also expose
 * targets under that scheme (e.g. nkeimhogjdpnpccoofpliimaahmaaome), and their
 * paths do not contain our files.
 *
 * `new URL(url).origin` is the literal string "null" for this non-special
 * scheme, so the id has to be parsed out of the path.
 */
export async function extensionId(browser, port = PORTS.browser) {
  const sw = await findServiceWorker(browser, { port });
  if (!sw) throw new Error(`the "${EXT_NAME}" service worker never registered`);
  const m = /^chrome-extension:\/\/([a-p]{32})\//.exec(sw.url);
  if (!m) throw new Error(`could not read an extension id out of ${sw.url}`);
  return m[1];
}

/**
 * Open the side panel as the test driver.
 *
 * Everything is driven from an extension PAGE, never from the service worker:
 * `chrome.runtime.sendMessage` sent from the service worker has no receiving
 * end (a worker does not receive its own broadcast), so every call made that
 * way fails with "Could not establish connection". The panel is also the real
 * user interface, so driving it is the more honest test.
 *
 * The panel is destroyed by an extension reload. After a reload the service
 * worker is dormant — nothing wakes it until an extension page loads — so a
 * test that reloads must keep the id it already has and reopen the panel with
 * panelUrl(), rather than waiting for a worker that will never appear.
 */
export async function openDriver(browser, port = PORTS.browser) {
  const id = await extensionId(browser, port);
  return await openPanel(browser, panelUrl(id));
}

/** The side panel's URL for a known extension id. */
export function panelUrl(id) {
  return `chrome-extension://${id}/ui/panel.html`;
}

/**
 * Open the REAL side panel (`chrome.sidePanel.open`) for the fixture tab and
 * attach to it as a page.
 *
 * Preview tests must not drive the panel as an ordinary tab. Chrome does not
 * load media for a hidden renderer: a background tab sits at
 * `networkState = LOADING` indefinitely and never reaches readyState 2, so every
 * preview check would fail for a reason that has nothing to do with the code
 * (measured: an element loaded straight from the same URL plays fine the moment
 * that tab is brought to the front). Only the real side panel is on screen at
 * the same time as the page it belongs to, which is also the arrangement the
 * brief describes, so that is what these tests drive.
 *
 * Returns the attached Page, carrying `tabId` — the one tab the panel was opened
 * for and verified to follow — plus the throwaway opener tab closed.
 */
export async function openSidePanel(browser, { pageUrl, port = PORTS.browser, timeoutMs = 15000 } = {}) {
  const id = await extensionId(browser, port);
  const opener = await openPanel(browser, panelUrl(id));

  // A panel document opened by an earlier group can still be alive, and a panel
  // that follows a tab whose page is long gone paints an empty list — which is
  // indistinguishable from a broken panel. Remember what exists now so the panel
  // this call opens is preferred over that leftover.
  const knownPanels = new Set(
    (await fetchJson(`http://127.0.0.1:${port}/json/list`, 3, 200))
      .filter((t) => t.type === "page" && t.url.endsWith("/ui/panel.html"))
      .map((t) => t.id)
  );

  // The panel binds to whichever tab is active when it opens, so put the page
  // under test in front first — otherwise it renders a different tab's items
  // until the user happens to switch tabs. A restart (group d) closes every
  // tab, so create the page again when it is gone.
  //
  // `sidePanel.open()` needs a live user activation, and Chrome occasionally
  // refuses the one handed to it through the debugging protocol — measured
  // roughly one run in ten, always right after a browser restart, when no
  // window is frontmost yet. Every evaluate carries a fresh activation, so the
  // call is retried instead of ending the group over a harness hiccup.
  let opened = null;
  let boundTabId = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    await opener.send("Page.bringToFront").catch(() => {});
    try {
      const res = await opener.evaluate(`
        const tabs = await chrome.tabs.query({});
        let t = tabs.find(t => (t.url || '').startsWith(${JSON.stringify(pageUrl)}));
        if (!t) t = await chrome.tabs.create({ url: ${JSON.stringify(pageUrl)}, active: true });
        else if (!t.active) await chrome.tabs.update(t.id, { active: true });
        await chrome.sidePanel.open({ tabId: t.id });
        return { tabId: t.id };
      `);
      boundTabId = res && res.tabId;
      opened = "ok";
    } catch (e) {
      opened = `attempt ${attempt}: ${(e && e.message) || e}`;
    }
    if (opened === "ok") break;
    await new Promise((r) => setTimeout(r, 200 * attempt));
  }
  if (opened !== "ok") throw new Error(`could not open the side panel: ${opened}`);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`, 3, 200);
    const panels = targets.filter(
      (t) => t.type === "page" && t.url.endsWith("/ui/panel.html") && t.id !== opener.targetId
    );
    const target = panels.find((t) => !knownPanels.has(t.id)) || panels[0];
    if (target) {
      const { sessionId } = await browser.cdp.send("Target.attachToTarget", { targetId: target.id, flatten: true });
      const panel = new Page(browser.cdp, sessionId);
      await panel.enable();
      panel.targetId = target.id;
      panel.tabId = boundTabId;
      await waitForLoad(panel, target.url, { timeoutMs, label: "the side panel to load" });
      await panel.waitFor("document.querySelector('#jobs') !== null", { timeoutMs, label: "the side panel to boot" }).catch(() => {});
      // And it must end up following the tab this call opened it for: the panel
      // reports the tab it follows, so ask it instead of trusting tab order.
      if (boundTabId != null) {
        for (let attempt = 1; attempt <= 12; attempt++) {
          const own = await panel
            .evalSync("(window.__vgPanel && window.__vgPanel.tabId) || null")
            .catch(() => null);
          if (own === boundTabId) break;
          await panel
            .evaluate(`
              const tabs = await chrome.tabs.query({});
              const t = tabs.find(t => t.id === ${JSON.stringify(boundTabId)});
              if (t && !t.active) await chrome.tabs.update(t.id, { active: true });
              await chrome.sidePanel.open({ tabId: ${JSON.stringify(boundTabId)} });
              return 'ok';
            `)
            .catch(() => {});
          await new Promise((r) => setTimeout(r, 200 * attempt));
        }
      }
      await closePage(browser, opener);
      return panel;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("the side panel never appeared as a target");
}

/**
 * Wait for an extension page to finish loading, and when it does not, report
 * what it is still waiting for.
 *
 * A load that never completes surfaces as a bare "timed out waiting for
 * document.readyState === 'complete'" that names no resource, which says
 * nothing about the cause. The pending subresources do.
 */
async function waitForLoad(page, url, { timeoutMs = 20000, label = "the page to load" } = {}) {
  try {
    await page.waitFor("document.readyState === 'complete'", { timeoutMs, label });
  } catch (err) {
    const detail = await page
      .evalSync(`JSON.stringify({
        readyState: document.readyState,
        fonts: document.fonts ? document.fonts.status : null,
        pending: performance.getEntriesByType('resource')
          .filter((e) => e.responseEnd === 0).map((e) => e.name).slice(0, 8),
      })`)
      .catch((e) => `unavailable (${e.message})`);
    throw new Error(`${err.message} — ${url} still loading: ${detail}`);
  }
}

/** Open an extension page and wait for it to finish loading. */
export async function openPanel(browser, url) {
  const page = await browser.newPage(url);
  await page.goto(url);
  await waitForLoad(page, url);
  // The panel boots asynchronously (it queries tabs and storage).
  await page.waitFor("document.querySelector('#jobs') !== null", { timeoutMs: 15000 }).catch(() => {});
  return page;
}

/** Close a page opened with openPanel/newPage. */
export async function closePage(browser, page) {
  await browser.cdp.send("Target.closeTarget", { targetId: page.targetId }).catch(() => {});
}

/** Evaluate an expression inside a privileged extension context. */
export function makeEval(browser, sessionId) {
  return async function evaluate(expression) {
    const res = await browser.cdp.send(
      "Runtime.evaluate",
      {
        expression: `(async () => { ${expression} })()`,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      },
      sessionId
    );
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error(`eval failed: ${d.text} ${d.exception?.description || ""}`.trim());
    }
    return res.result?.value;
  };
}

/** Read every detected item for a tab, the way the panel does. */
export async function scanItems(evaluate, tabId) {
  const res = await evaluate(`
    return await chrome.runtime.sendMessage({ type: 'GET_SCAN', tabId: ${tabId} });
  `);
  return (res && res.items) || [];
}

/** Read the job list. */
export async function jobs(evaluate) {
  const res = await evaluate(`return await chrome.runtime.sendMessage({ type: 'GET_JOBS' });`);
  return (res && res.jobs) || [];
}

/** Start a download and return the created job. */
export async function startJob(evaluate, { tabId, item, variant = null }) {
  return await evaluate(`
    return await chrome.runtime.sendMessage({
      type: 'START_JOB',
      tabId: ${tabId},
      item: ${JSON.stringify(item)},
      variant: ${JSON.stringify(variant)}
    });
  `);
}

/**
 * Wait until `predicate(job)` holds for the job with this id.
 * Returns the job, or throws with the job's last state on timeout.
 */
export async function waitForJob(evaluate, jobId, predicate, { timeoutMs = 90000, intervalMs = 300 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const all = await jobs(evaluate);
    last = all.find((j) => j.id === jobId) || null;
    if (last && predicate(last)) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(
    `timed out waiting for job ${jobId}; last state: ${last ? last.state : "missing"}` +
      (last && last.error ? ` (${last.error.code}: ${last.error.message})` : "") +
      (last && last.note ? ` [${last.note}]` : "")
  );
}

/** The active tab id for a URL prefix, as seen by the extension. */
export async function tabIdFor(evaluate, urlPrefix) {
  return await evaluate(`
    const tabs = await chrome.tabs.query({});
    const t = tabs.find(t => (t.url || '').startsWith(${JSON.stringify(urlPrefix)}));
    return t ? t.id : -1;
  `);
}

/**
 * Find the extension's own tab (the panel) by URL, creating it if needed.
 * Panels created via `Target.createTarget` stay open until the browser closes,
 * so resize or reload them rather than opening a second copy.
 */
export async function findExtensionTab(browser, { port = PORTS.browser, urlIncludes }) {
  const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`);
  return targets.find((t) => t.type === "page" && t.url.includes(urlIncludes)) || null;
}

/** Kill a child process without throwing if it already exited. */
export function kill(proc) {
  try {
    proc.kill();
  } catch {
    /* already gone */
  }
}
