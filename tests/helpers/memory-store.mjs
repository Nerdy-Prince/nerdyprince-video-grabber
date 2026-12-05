// ---------------------------------------------------------------------------
// A storage sink backed by a plain object, implementing the same contract as
// the OPFS store used by the offscreen document. Used by the engine tests.
//
// Writes are accepted out of order but always read back in write order, which
// is the property the engine promises: segments fetched in parallel are
// written in index order.
// ---------------------------------------------------------------------------

export function createMemoryStore() {
  const files = new Map(); // name -> { chunks: [], size, recorded, seq: [] }

  return {
    files,

    async open(name) {
      let rec = files.get(name);
      if (!rec) {
        rec = { chunks: [], size: 0, recorded: 0, seq: [] };
        files.set(name, rec);
      }
      const f = rec;

      const handle = {
        get size() {
          return f.size;
        },

        /** Byte end of the last write the store recorded, like the OPFS sidecar. */
        get recordedSize() {
          return f.recorded;
        },

        /** Bytes on disk no write recorded: an append the process did not finish. */
        get unrecordedBytes() {
          return Math.max(0, f.size - f.recorded);
        },

        /** Recorded write order, for resuming with the right placement. */
        get sequence() {
          return f.seq.slice();
        },

        async writeAttachment(id, bytes) {
          f.chunks.push({ id: `att:${id}`, bytes: new Uint8Array(bytes) });
          f.size += bytes.length;
          f.recorded = f.size;
          f.seq.push(id);
        },

        async write(writeId, bytes) {
          f.chunks.push({ id: `w${writeId}`, bytes: new Uint8Array(bytes) });
          f.size += bytes.length;
          f.recorded = f.size;
          f.seq.push(writeId);
        },

        async append(bytes) {
          f.chunks.push({ id: `a${f.chunks.length}`, bytes: new Uint8Array(bytes) });
          f.size += bytes.length;
          f.recorded = f.size;
        },

        async truncate() {
          await handle.truncateTo(0);
        },

        async truncateTo(length) {
          const keep = Math.max(0, Math.min(Number(length) || 0, f.size));
          // Cut bytes off the tail so the surviving chunk ids stay valid.
          let excess = f.size - keep;
          while (excess > 0 && f.chunks.length) {
            const last = f.chunks[f.chunks.length - 1];
            if (last.bytes.length <= excess) {
              excess -= last.bytes.length;
              f.chunks.pop();
            } else {
              last.bytes = last.bytes.subarray(0, last.bytes.length - excess);
              excess = 0;
            }
          }
          // A cut below the recorded boundary leaves write ids that no longer
          // describe anything on disk.
          if (keep < f.recorded) f.seq = [];
          f.size = keep;
          f.recorded = Math.min(f.recorded, keep);
        },

        async hasWrite(id) {
          return f.chunks.some((c) => c.id === id || c.id === `att:${id}`);
        },

        async readAll() {
          const out = new Uint8Array(f.size);
          let off = 0;
          for (const c of f.chunks) {
            out.set(c.bytes, off);
            off += c.bytes.length;
          }
          return out;
        },

        async close() {},
      };

      return handle;
    },

    /**
     * Test hook: put bytes on disk that no write recorded, the way a process
     * killed mid-append leaves a partial chunk behind.
     */
    tearTail(name, bytes) {
      const f = files.get(name);
      if (!f) throw new Error(`no such file: ${name}`);
      f.chunks.push({ id: `tear${f.chunks.length}`, bytes: new Uint8Array(bytes) });
      f.size += bytes.length;
    },

    /** Read a stored file's bytes, or null. */
    read(name) {
      const f = files.get(name);
      if (!f) return null;
      const out = new Uint8Array(f.size);
      let off = 0;
      for (const c of f.chunks) {
        out.set(c.bytes, off);
        off += c.bytes.length;
      }
      return out;
    },

    /** Drop a file, matching the OPFS store's `remove`. */
    async remove(name) {
      return files.delete(name);
    },

    async list() {
      return [...files.keys()];
    },
  };
}
