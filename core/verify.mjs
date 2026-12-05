// ---------------------------------------------------------------------------
// Structural verification of a finished download.
//
// Runs inside the extension before the file is handed to chrome.downloads, so
// a truncated or misplaced download is reported as VERIFY_FAILED instead of
// being saved as a silently broken file.
//
// Both checks stream or sample rather than assuming, and both return reasons
// as well as a boolean so the panel can explain the failure.
// ---------------------------------------------------------------------------

import { readFourcc, readU32 } from "./bytes.mjs";

export const TS_PACKET_SIZE = 188;

/**
 * MPEG-TS structural check.
 *
 * A well-formed transport stream is a whole number of 188-byte packets, each
 * starting with sync byte 0x47. We check the first packet, the last packet and
 * a sample of packets across the file (checking every one is O(n) over a file
 * that may be gigabytes; sampling catches every realistic truncation because
 * a truncation shifts every later boundary).
 *
 * For a streaming check pass `{ totalSize }` and the first+last chunks only.
 */
export function checkTs(bytes, opts = {}) {
  const b = bytes;
  const len = opts.totalSize != null ? opts.totalSize : b.length;
  const reasons = [];

  if (len === 0) return { ok: false, reasons: ["empty stream"] };
  if (len % TS_PACKET_SIZE !== 0) {
    reasons.push(`size ${len} is not a multiple of ${TS_PACKET_SIZE} (remainder ${len % TS_PACKET_SIZE})`);
  }

  const sampleLimit = opts.sampleCount || 16;
  const sampleStep = Math.max(1, Math.floor(len / TS_PACKET_SIZE / sampleLimit));

  for (let pkt = 0; pkt < len / TS_PACKET_SIZE; pkt += sampleStep) {
    const off = pkt * TS_PACKET_SIZE;
    if (off >= b.length) break;
    if (b[off] !== 0x47) {
      reasons.push(`no 0x47 sync byte at offset ${off} (packet ${pkt})`);
      break;
    }
  }

  // Always check the very first and very last packet explicitly: sampling
  // alone can miss a truncated tail when the remainder is a multiple of 188.
  if (b.length >= TS_PACKET_SIZE && b[0] !== 0x47) {
    if (!reasons.some((r) => r.includes("offset 0 "))) reasons.push("no 0x47 sync byte at offset 0");
  }
  const lastOff = Math.floor((len - 1) / TS_PACKET_SIZE) * TS_PACKET_SIZE;
  if (lastOff < b.length && b[lastOff] !== 0x47) {
    reasons.push(`no 0x47 sync byte at the last packet (offset ${lastOff})`);
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * ISO-BMFF (MP4) box walk.
 *
 * Returns { ok, boxes, reasons, hasMoov }. `boxes` lists top-level fourccs so
 * callers (and tests) can assert structure. A file is accepted when every box
 * is well-formed and a `moov` box is present before any `mdat` that follows it
 * (players need moov; a truncated download usually loses moov when it was
 * written at the end, which is exactly the case we must catch).
 */
export function parseMp4Boxes(bytes) {
  const b = bytes;
  const boxes = [];
  const reasons = [];
  let off = 0;

  while (off < b.length) {
    if (off + 8 > b.length) {
      reasons.push(`truncated box header at offset ${off}`);
      break;
    }
    let size = readU32(b, off);
    const type = readFourcc(b, off + 4);
    let header = 8;

    if (size === 1) {
      // 64-bit largesize
      if (off + 16 > b.length) {
        reasons.push(`truncated 64-bit box header at offset ${off}`);
        break;
      }
      const hi = readU32(b, off + 8);
      const lo = readU32(b, off + 12);
      size = hi * 2 ** 32 + lo;
      header = 16;
      if (!Number.isSafeInteger(size)) {
        reasons.push(`box '${type}' largesize exceeds safe integer range`);
        break;
      }
    } else if (size === 0) {
      // box extends to end of file
      size = b.length - off;
    }

    if (size < header) {
      reasons.push(`box '${type}' at ${off} has invalid size ${size}`);
      break;
    }
    if (off + size > b.length) {
      reasons.push(`box '${type}' at ${off} claims ${size} bytes but only ${b.length - off} remain`);
      break;
    }

    boxes.push({ type, offset: off, size });
    off += size;
  }

  const hasMoov = boxes.some((x) => x.type === "moov");
  if (!hasMoov) reasons.push("no moov box");
  if (!boxes.some((x) => x.type === "mdat") && !boxes.some((x) => x.type === "moof")) {
    reasons.push("no mdat/moof box (no media data)");
  }

  return { ok: reasons.length === 0, boxes, reasons, hasMoov };
}

/** High-level dispatcher used by the pipeline. */
export function verifyOutput(kind, bytes, opts = {}) {
  if (kind === "ts") {
    const r = checkTs(bytes, opts);
    return { ok: r.ok, format: "ts", reasons: r.reasons };
  }
  if (kind === "mp4") {
    const r = parseMp4Boxes(bytes);
    return { ok: r.ok, format: "mp4", reasons: r.reasons, boxes: r.boxes.map((x) => x.type) };
  }
  return { ok: false, format: kind, reasons: [`unknown output format ${kind}`] };
}
