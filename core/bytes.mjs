// ---------------------------------------------------------------------------
// Byte helpers shared by the downloader, the verifiers and the tests.
//
// Pure functions only — no chrome.* and no DOM — so this module loads
// unchanged in a service worker, in an offscreen document and in Node.
// ---------------------------------------------------------------------------

/** Normalize ArrayBuffer | TypedArray | DataView to a Uint8Array view. */
export function toUint8(input) {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new TypeError("toUint8: unsupported input");
}

/** Concatenate byte chunks into one Uint8Array. */
export function concatChunks(chunks) {
  let total = 0;
  for (const c of chunks) total += toUint8(c).byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    const u = toUint8(c);
    out.set(u, off);
    off += u.byteLength;
  }
  return out;
}

export function hexToBytes(hex, expectedLength) {
  const s = String(hex).replace(/^0x/i, "");
  if (s.length % 2 !== 0) throw new Error("hexToBytes: odd length");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  if (expectedLength != null && out.length !== expectedLength) {
    throw new Error(`hexToBytes: expected ${expectedLength} bytes, got ${out.length}`);
  }
  return out;
}

export function bytesToHex(u8) {
  let s = "";
  for (const b of toUint8(u8)) s += b.toString(16).padStart(2, "0");
  return s;
}

/** Big-endian uint32 read; returns undefined when out of range. */
export function readU32(b, off) {
  if (off + 4 > b.length) return undefined;
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}

/** Read a 4-byte ASCII fourcc. */
export function readFourcc(b, off) {
  if (off + 4 > b.length) return "";
  return String.fromCharCode(b[off], b[off + 1], b[off + 2], b[off + 3]);
}

/**
 * Resolve a possibly-relative URL against a base, mirroring how a browser
 * resolves playlist URIs. Absolute URLs (and data/blob: URIs) pass through.
 */
export function resolveUrl(base, rel) {
  if (rel == null) return "";
  const s = String(rel).trim();
  if (!s) return "";
  if (/^(https?:|blob:|data:)/i.test(s)) return s;
  try {
    return new URL(s, base).href;
  } catch {
    return s;
  }
}
