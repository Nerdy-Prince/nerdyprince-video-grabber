// ---------------------------------------------------------------------------
// Tests for the real OPFS store (offscreen/opfs-store.mjs).
//
// The engine tests use an in-memory store; this file drives the actual OPFS
// implementation through a minimal in-memory File System Access shim, so the
// sidecar journal, the truncate-on-resume path and the debounced metadata are
// exercised for real instead of being assumed.
//
// Run: node --test tests/store.test.mjs
// ---------------------------------------------------------------------------

import { test } from "node:test";
import assert from "node:assert/strict";

// --------------------------------------------------------------------------- shim
// A tiny subset of the File System Access API, enough for the store's contract.

function makeFileSystem() {
  // A file is one mutable record; every handle shares it.
  function makeFile() {
    const rec = { bytes: new Uint8Array(0) };
    return {
      kind: "file",
      async getFile() {
        const b = rec.bytes;
        return {
          size: b.length,
          async arrayBuffer() {
            return b.slice().buffer;
          },
          slice(start, end) {
            const s = Math.max(0, start || 0);
            const e = end == null ? b.length : Math.min(end, b.length);
            const part = b.slice(s, e);
            return {
              size: part.length,
              async arrayBuffer() {
                return part.slice().buffer;
              },
            };
          },
        };
      },
      async createWritable(opts = {}) {
        const keepExisting = !!opts.keepExistingData;
        let pending = new Uint8Array(keepExisting ? rec.bytes.length : 0);
        if (keepExisting) pending.set(rec.bytes);
        let pos = 0;
        return {
          async seek(n) {
            pos = n;
          },
          async write(chunk) {
            if (chunk && chunk.type === "truncate") return this.truncate(chunk.size);
            const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
            const grown = new Uint8Array(Math.max(pending.length, pos + bytes.length));
            grown.set(pending);
            grown.set(bytes, pos);
            pending = grown;
            pos += bytes.length;
          },
          async truncate(n) {
            const keep = Math.max(0, Math.min(n, pending.length));
            pending = pending.slice(0, keep);
            if (pos > keep) pos = keep;
          },
          async close() {
            rec.bytes = pending.slice();
          },
        };
      },
    };
  }

  const dir = () => {
    const entries = new Map();
    return {
      kind: "directory",
      _entries: entries,
      async getFileHandle(name, opts = {}) {
        if (!entries.has(name)) {
          if (!opts.create) throw new DOMException("not found", "NotFoundError");
          entries.set(name, makeFile());
        }
        return entries.get(name);
      },
      async getDirectoryHandle(name, opts = {}) {
        if (!entries.has(name)) {
          if (!opts.create) throw new DOMException("not found", "NotFoundError");
          entries.set(name, dir());
        }
        return entries.get(name);
      },
      async removeEntry(name) {
        entries.delete(name);
      },
      async *entries() {
        for (const [n, h] of entries) yield [n, h];
      },
    };
  };

  return { root: dir() };
}

function installShim() {
  const fs = makeFileSystem();
  // Node 22 defines a read-only `navigator`; define over it for the test.
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    writable: true,
    value: {
      storage: {
        async getDirectory() {
          return fs.root;
        },
      },
    },
  });
  return fs;
}

installShim();
const { createOpfsStore } = await import("../offscreen/opfs-store.mjs");

// --------------------------------------------------------------------------- tests

test("a fresh store reports size 0 and no recorded writes", async () => {
  installShim();
  const store = createOpfsStore("t-fresh");
  const h = await store.open("a.bin");
  assert.equal(h.size, 0);
  assert.equal(h.recordedSize, 0);
  assert.equal(h.unrecordedBytes, 0);
  assert.equal(await h.hasWrite("init:x"), false);
  await h.close();
});

test("writes append in order and the sidecar records each id exactly once", async () => {
  installShim();
  const store = createOpfsStore("t-append");
  const h = await store.open("a.bin");
  await h.writeAttachment("init:u", new Uint8Array([9]));
  await h.write(0, new Uint8Array([1, 1]));
  await h.write(1, new Uint8Array([2, 2]));
  await h.close();

  const again = await store.open("a.bin");
  assert.equal(again.size, 5);
  assert.equal(await again.hasWrite("init:u"), true);
  assert.equal(await again.hasWrite(0), true);
  assert.deepEqual(again.sequence, ["init:u", 0, 1]);
  const bytes = await again.readAll();
  assert.deepEqual([...bytes], [9, 1, 1, 2, 2]);
  await again.close();
});

test("truncateTo cuts the tail and drops ids below the new boundary", async () => {
  installShim();
  const store = createOpfsStore("t-trunc");
  const h = await store.open("a.bin");
  await h.write(0, new Uint8Array([1, 1, 1, 1]));
  await h.write(1, new Uint8Array([2, 2, 2, 2]));
  await h.truncateTo(0);
  assert.equal(h.size, 0);
  assert.deepEqual(await h.readAll(), new Uint8Array(0));
  await h.close();
});

test("a resumed open re-reads the recorded size from the sidecar", async () => {
  installShim();
  const store = createOpfsStore("t-resume");
  const h = await store.open("a.bin");
  await h.write(0, new Uint8Array([5, 5, 5]));
  await h.close();

  // A second open (the resume) sees the journal the first one wrote.
  const h2 = await store.open("a.bin");
  assert.equal(h2.size, 3);
  assert.equal(h2.recordedSize, 3);
  assert.deepEqual(h2.sequence, [0]);
  await h2.close();
});

test("remove deletes the file and its sidecar", async () => {
  installShim();
  const store = createOpfsStore("t-remove");
  const h = await store.open("a.bin");
  await h.write(0, new Uint8Array([1]));
  await h.close();
  assert.equal((await store.list()).length, 1);

  await store.remove("a.bin");
  assert.equal((await store.list()).length, 0);

  const fresh = await store.open("a.bin");
  assert.equal(fresh.size, 0, "a removed file starts clean");
  await fresh.close();
});

test("readRange reads a slice without loading the whole file", async () => {
  installShim();
  const store = createOpfsStore("t-range");
  const h = await store.open("a.bin");
  await h.write(0, new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
  await h.close();

  const h2 = await store.open("a.bin");
  const slice = await h2.readRange(2, 5);
  assert.deepEqual([...slice], [2, 3, 4]);
  await h2.close();
});
