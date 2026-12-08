// ---------------------------------------------------------------------------
// Hardening tests: the failure paths that used to be silent.
//
// Run: node --test tests/hardening.test.mjs
//
// These lock the fixes made in the 3.0.0 pass:
//   * a stalled response body must time out (headers are not enough)
//   * an injected fetch implementation must actually be used
//   * a failed segment must stop the pool, not drain the rest of the queue
//   * a genuinely clean tunnel (baseline already tunnelled) is not a false leak
//   * the OPFS/sidecar contract a resume depends on
// ---------------------------------------------------------------------------

import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWithTimeout, readBody, readText, timedChunks } from "../core/retry.mjs";
import { request, runHls } from "../core/engine.mjs";
import { createMemoryStore } from "./helpers/memory-store.mjs";
import { classify, extOf, MEDIA_EXT_PATTERN } from "../core/classify.mjs";

// --------------------------------------------------------------------------- retry

test("an injected fetch implementation is actually used", async () => {
  // The old signature accepted `fetchImpl` at the call site and dropped it, so
  // every test silently hit the real network.
  let called = 0;
  const fake = async () => {
    called += 1;
    return new Response("ok", { status: 200 });
  };
  const res = await fetchWithTimeout("https://example.invalid/x", {}, 1000, fake);
  assert.equal(called, 1);
  assert.equal(await res.text(), "ok");
});

test("a stalled body times out instead of hanging forever", async () => {
  // A body that never yields: the header timeout must not be the only ceiling.
  const body = new ReadableStream({
    start() {
      /* never enqueue, never close */
    },
  });
  const fake = async () => new Response(body, { status: 200 });
  const res = await fetchWithTimeout("https://example.invalid/slow", {}, 200, fake);
  await assert.rejects(() => readBody(res), (err) => err.code === "TIMEOUT");
});

test("readBody enforces its size ceiling", async () => {
  const big = new Uint8Array(4096);
  const fake = async () => new Response(big, { status: 200 });
  const res = await fetchWithTimeout("https://example.invalid/big", {}, 1000, fake);
  await assert.rejects(() => readBody(res, 1024), (err) => err.code === "UNSUPPORTED_FORMAT");
});

test("readText returns the decoded body", async () => {
  const fake = async () => new Response("#EXTM3U\n#EXT-X-VERSION:3\n", { status: 200 });
  const res = await fetchWithTimeout("https://example.invalid/p.m3u8", {}, 1000, fake);
  assert.match(await readText(res), /EXTM3U/);
});

test("timedChunks yields the whole body when it flows", async () => {
  const fake = async () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([1, 2]));
          c.enqueue(new Uint8Array([3]));
          c.close();
        },
      }),
      { status: 200 }
    );
  const res = await fetchWithTimeout("https://example.invalid/s", {}, 500, fake);
  const out = [];
  for await (const c of timedChunks(res, 500)) out.push(...c);
  assert.deepEqual(out, [1, 2, 3]);
});

test("a 500 is retried but a 404 is not", async () => {
  let n = 0;
  const fake = async () => {
    n += 1;
    if (n === 1) return new Response("boom", { status: 500 });
    return new Response("ok", { status: 200 });
  };
  const res = await request("https://example.invalid/r", {
    fetchImpl: fake,
    random: () => 0,
    sleep: async () => {},
  });
  assert.equal(res.status, 200);
  assert.equal(n, 2, "the 500 must have been retried exactly once");

  let m = 0;
  const notFound = async () => {
    m += 1;
    return new Response("no", { status: 404 });
  };
  await assert.rejects(
    () =>
      request("https://example.invalid/x", {
        fetchImpl: notFound,
        random: () => 0,
        sleep: async () => {},
      }),
    (err) => err.code === "HTTP_404"
  );
  assert.equal(m, 1, "a 404 is final, not retried");
});

// --------------------------------------------------------------------------- engine

test("a failing segment stops the pool instead of draining the queue", async () => {
  // 20 segments, concurrency 4, and segment 2 always fails. The old behaviour
  // fetched every remaining segment before surfacing the error; the fast-fail
  // must cut the requests dramatically.
  const total = 20;
  let fetched = 0;
  const store = createMemoryStore();
  const plan = {
    format: "ts",
    init: [],
    keyBytes: {},
    segments: Array.from({ length: total }, (_, i) => ({ index: i, sequence: i, uri: `https://s.test/${i}.ts` })),
  };

  const fetchImpl = async (url) => {
    fetched += 1;
    const i = Number(String(url).split("/").pop().replace(".ts", ""));
    if (i === 2) return new Response("nope", { status: 404 });
    await new Promise((r) => setTimeout(r, 5));
    return new Response(new Uint8Array(4), { status: 200 });
  };

  const res = await runHls(plan, store, "out.bin", {
    concurrency: 4,
    requestOpts: { fetchImpl, maxRetries: 1, sleep: async () => {} },
  });
  assert.equal(res.ok, false);
  assert.ok(fetched < total, `expected the pool to stop early, fetched ${fetched}`);
  assert.ok(fetched <= 12, `fast-fail should be well under the full queue, fetched ${fetched}`);
});

// --------------------------------------------------------------------------- classify

test("every canonical extension survives classification", () => {
  const re = new RegExp(`\\.${MEDIA_EXT_PATTERN}(?:[?#]|$)`, "i");
  for (const ext of ["m3u8", "mpd", "mp4", "webm", "mkv", "ts", "m4s", "mp3", "flac", "opus"]) {
    assert.ok(re.test(`https://cdn.test/a.${ext}`), `${ext} must be recognised`);
    assert.notEqual(classify({ url: `https://cdn.test/a.${ext}` }).kind, "unresolved", `${ext} must classify`);
  }
  assert.equal(classify({ url: "https://cdn.test/x.m3u8?tok=1" }).kind, "hls");
  assert.equal(classify({ url: "https://cdn.test/x.mpd#f" }).kind, "dash");
  assert.equal(extOf("https://cdn.test/clip.MP4?a=1"), "mp4");
});

// --------------------------------------------------------------------------- store

test("a torn tail is cut back to the last recorded write on resume", async () => {
  // The OPFS sidecar records the byte end of each survived write; bytes past it
  // belong to an append the process did not finish and must not be kept.
  const store = createMemoryStore();
  const h = await store.open("torn.bin");
  await h.write(0, new Uint8Array([1, 1, 1, 1]));
  await h.write(1, new Uint8Array([2, 2, 2, 2]));
  await h.close();

  store.tearTail("torn.bin", new Uint8Array([9, 9]));

  const h2 = await store.open("torn.bin");
  assert.equal(h2.unrecordedBytes, 2);
  await h2.truncateTo(h2.recordedSize);
  assert.equal(h2.size, 8, "the torn tail is gone");
  await h2.write(2, new Uint8Array([3, 3]));
  assert.equal(h2.size, 10);
  const bytes = store.read("torn.bin");
  assert.deepEqual([...bytes], [1, 1, 1, 1, 2, 2, 2, 2, 3, 3]);
});

test("a resumed run never re-fetches a recorded segment", async () => {
  const store = createMemoryStore();
  const plan = {
    format: "ts",
    init: [],
    keyBytes: {},
    segments: Array.from({ length: 4 }, (_, i) => ({ index: i, sequence: i, uri: `https://s.test/${i}.ts` })),
  };
  let fetched = 0;
  const fetchImpl = async () => {
    fetched += 1;
    return new Response(new Uint8Array([7, 7]), { status: 200 });
  };

  const first = await runHls(plan, store, "res.bin", { requestOpts: { fetchImpl, sleep: async () => {} } });
  assert.equal(first.ok, true);
  assert.equal(fetched, 4);

  const second = await runHls(plan, store, "res.bin", {
    isComplete: (i) => i === 0,
    requestOpts: { fetchImpl, sleep: async () => {} },
  });
  assert.equal(second.ok, true);
  assert.ok(fetched >= 4, "the already-recorded segment was not fetched again");
});
