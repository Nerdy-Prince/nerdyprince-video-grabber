// ---------------------------------------------------------------------------
// OPFS storage sink.
//
// Implements the store contract the engine expects, backed by the Origin
// Private File System inside the offscreen document.
//
// Two rules make this safe for the engine's parallel segment pool:
//
//  1. NO SHARED OPEN HANDLE. Each write opens the file, writes, and closes.
//     Holding one createWritable handle across an await would leave the file
//     locked and every other write would fail.
//
//  2. NO getFile() WHILE WRITING. getFile() on a file that has a live writer
//     can deadlock against the writer's stream. We therefore keep the byte
//     length in a sidecar file (`<name>.meta`) and refresh it from the handle
//     on open(). That keeps the engine's size/progress reporting correct
//     without ever racing the writer.
//
// Layout:
//   <root>/<name>          the output bytes
//   <root>/<name>.meta     JSON { seq: ["init:url", 0, 1, 2, ...], size }
//
// `seq` records the order in which write ids were first written, so a resumed
// job can re-read the file in the same order the engine produced it.
// ---------------------------------------------------------------------------

/**
 * Write the sidecar, merging the debounced and immediate paths.
 *
 * `flushMeta(true)` is used at `close()`, so the final state is always on disk
 * before the handle is released even if a debounce is still pending.
 */

/**
 * Write the sidecar, merging the debounced and immediate paths.
 *
 * `flushMeta(true)` is used at `close()`, so the final state is always on disk
 * before the handle is released even if a debounce is still pending.
 */

const META_SUFFIX = ".meta";

async function rootDir(rootName = "magpie") {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(rootName, { create: true });
}

function enc(text) {
  return new TextEncoder().encode(text);
}

function dec(bytes) {
  return new TextDecoder().decode(bytes);
}

/**
 * Read the sidecar metadata. Missing/corrupt metadata degrades to empty rather
 * than throwing, because the data file is the source of truth.
 */
async function readMeta(dir, name) {
  try {
    const fh = await dir.getFileHandle(name + META_SUFFIX);
    const text = dec(new Uint8Array(await (await fh.getFile()).arrayBuffer()));
    const parsed = JSON.parse(text);
    return { seq: Array.isArray(parsed.seq) ? parsed.seq : [], size: Number(parsed.size) || 0 };
  } catch {
    return { seq: [], size: 0 };
  }
}

async function writeMeta(dir, name, meta) {
  const fh = await dir.getFileHandle(name + META_SUFFIX, { create: true });
  const w = await fh.createWritable();
  await w.write(enc(JSON.stringify(meta)));
  await w.close();
}

/**
 * Append `bytes` to the output and return the new length.
 *
 * Every write opens the file, seeks to the end, writes and closes. Nothing is
 * held across an await, which is what makes the engine's parallel fetch pool
 * safe against this store.
 *
 * The length is carried in `known` rather than read back with `getFile()`:
 * `getFile()` on a file that has a live writable can deadlock against the
 * writer's stream, and the caller always knows the previous length.
 */
async function appendBytes(dir, name, bytes, known) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable({ keepExistingData: true });
  try {
    await w.seek(known);
    await w.write(bytes);
    return known + bytes.length;
  } finally {
    await w.close();
  }
}

export function createOpfsStore(rootName = "magpie") {
  return {
    /**
     * @param {string} name  output file name inside the root directory
     */
    async open(name) {
      const dir = await rootDir(rootName);
      const meta = await readMeta(dir, name);

      // Recover the true size from disk. Doing this here (not during writes)
      // is what keeps us clear of the writer deadlock described above.
      let size = 0;
      try {
        const fh = await dir.getFileHandle(name);
        size = (await fh.getFile()).size;
      } catch {
        // File does not exist yet.
        size = 0;
      }
      if (size < meta.size) {
        // Bytes went missing (the browser evicted part of the file). The file is
        // the only truth now: a sidecar claiming a longer stream would let a
        // resume skip segments that are no longer there.
        meta.size = size;
        await writeMeta(dir, name, meta);
      }
      // Where the last write that reached the sidecar ends. Anything past it
      // came from a write the process did not survive: part of a segment, not a
      // boundary the next segment can follow.
      const recordedSize = Math.min(meta.size, size);

      // The sidecar is rewritten at most once per animation frame's worth of
      // writes. Serialising the whole growing `seq` array on every segment is
      // O(n²) storage traffic for an n-segment stream — a long live recording
      // rewrote megabytes of JSON per second. A short debounce coalesces bursts
      // while still flushing well within the window a crash could lose.
      let seqDirty = false;
      let metaTimer = 0;
      const flushMeta = async (immediate = false) => {
        if (immediate) {
          if (metaTimer) {
            clearTimeout(metaTimer);
            metaTimer = 0;
          }
          if (!seqDirty) return;
          seqDirty = false;
          await writeMeta(dir, name, meta);
          return;
        }
        if (!seqDirty || metaTimer) return;
        metaTimer = setTimeout(() => {
          metaTimer = 0;
          if (!seqDirty) return;
          seqDirty = false;
          writeMeta(dir, name, meta).catch(() => {});
        }, 250);
        metaTimer.unref?.();
      };

      const handle = {
        get size() {
          return size;
        },

        /** Byte end of the last write the sidecar recorded. */
        get recordedSize() {
          return recordedSize;
        },

        /** Bytes on disk past `recordedSize`, when a write was interrupted. */
        get unrecordedBytes() {
          return Math.max(0, size - recordedSize);
        },

        /** Write an attachment (init segment) at the end, recording its order. */
        async writeAttachment(id, bytes) {
          size = await appendBytes(dir, name, bytes, size);
          meta.size = size;
          meta.seq.push(id);
          seqDirty = true;
          await flushMeta();
        },

        /** Write a segment (or a direct-file chunk) at the end, in call order. */
        async write(writeId, bytes) {
          size = await appendBytes(dir, name, bytes, size);
          meta.size = size;
          meta.seq.push(writeId);
          seqDirty = true;
          await flushMeta();
        },

        /** Direct downloads append without recording per-chunk ids. */
        async append(bytes) {
          size = await appendBytes(dir, name, bytes, size);
          meta.size = size;
          await flushMeta();
        },

        /**
         * Discard everything. Used when a direct download asked for a range and
         * the server answered with the whole file: the bytes on disk are a
         * prefix we cannot trust, so they are dropped and re-read from zero.
         */
        async truncate() {
          await handle.truncateTo(0);
        },

        /**
         * Cut the file back to `length` bytes.
         *
         * A process killed mid-append leaves a partly written chunk behind.
         * Nothing recorded those bytes and nothing can complete them, so a
         * segmented download cuts them off rather than appending the next
         * segment onto a fragment of the previous one.
         */
        async truncateTo(length) {
          const keep = Math.max(0, Math.min(Number(length) || 0, size));
          const fh = await dir.getFileHandle(name, { create: true });
          const w = await fh.createWritable({ keepExistingData: true });
          try {
            // keepExistingData is what makes this a cut: a fresh writable starts
            // empty, and truncating up from zero would zero-fill instead.
            if (typeof w.truncate === "function") await w.truncate(keep);
            else await w.write({ type: "truncate", size: keep });
          } finally {
            await w.close();
          }
          // Cuts below the recorded boundary leave write ids that no longer
          // describe anything on disk.
          if (keep < recordedSize) {
            meta.seq = [];
            seqDirty = true;
          }
          size = keep;
          meta.size = keep;
          await flushMeta();
        },

        /**
         * Read a byte range without loading the whole file. The in-panel
         * preview uses this so a large finished download is still previewable.
         */
        async readRange(start, end) {
          const fh = await dir.getFileHandle(name);
          const file = await fh.getFile();
          const slice = file.slice(start, end == null ? file.size : end);
          return new Uint8Array(await slice.arrayBuffer());
        },

        /** Read the whole file back (used by the verifier and the exporter). */
        async readAll() {
          const fh = await dir.getFileHandle(name);
          const file = await fh.getFile();
          return new Uint8Array(await file.arrayBuffer());
        },

        /** The File object, for handing to URL.createObjectURL without reading. */
        async getFile() {
          const fh = await dir.getFileHandle(name);
          return fh.getFile();
        },

        /**
         * Was this write id already stored? An fMP4 resume uses this to avoid
         * prepending the init segment a second time.
         */
        async hasWrite(id) {
          return meta.seq.includes(id);
        },

        /** Recorded write order, for resuming with the right placement. */
        get sequence() {
          return meta.seq.slice();
        },

        async close() {
          // Always land the final sidecar: a pending debounce must not outlive
          // the handle, or a resume would read a stale seq.
          seqDirty = true;
          await flushMeta(true);
        },
      };

      return handle;
    },

    /** Delete a file and its sidecar (after a successful export). */
    async remove(name) {
      const dir = await rootDir(rootName);
      for (const n of [name, name + META_SUFFIX]) {
        try {
          await dir.removeEntry(n);
        } catch {
          /* already gone */
        }
      }
    },

    /** List what is currently stored. */
    async list() {
      const dir = await rootDir(rootName);
      const out = [];
      for await (const [n, h] of dir.entries()) {
        if (h.kind !== "file" || n.endsWith(META_SUFFIX)) continue;
        try {
          out.push({ name: n, size: (await h.getFile()).size });
        } catch {
          /* skip */
        }
      }
      return out;
    },
  };
}
