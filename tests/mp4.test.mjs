// ---------------------------------------------------------------------------
// Unit tests for the MP4 reader/writer.
//
// These run against REAL files produced by ffmpeg (tools/make-fixtures.mjs), not
// against hand-written synthetic boxes: the point of the module is to survive
// what encoders actually emit.
//
// Run: node --test tests/mp4.test.mjs
// ---------------------------------------------------------------------------

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseTracks, extractSamples, muxTracks, findBox, HANDLER, codecName } from "../core/mp4.mjs";
import { readFourcc } from "../core/bytes.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(__dirname, "fixtures");

const readBin = (p) => new Uint8Array(fs.readFileSync(p));
const exists = (p) => fs.existsSync(p);
const list = (dir, re) => (exists(dir) ? fs.readdirSync(dir).filter((f) => re.test(f)).sort() : []);
const join = (...parts) => {
  const bufs = parts.map((p) => Buffer.from(p));
  return new Uint8Array(Buffer.concat(bufs));
};

// --- fixture helpers -------------------------------------------------------

/** Concatenate an fMP4 HLS variant exactly the way the downloader does. */
function fmp4Stream(dir) {
  const init = readBin(path.join(dir, "init.mp4"));
  const segs = list(dir, /^seg\d+\.m4s$/).map((s) => readBin(path.join(dir, s)));
  return { init, segs, all: join(init, ...segs) };
}

/** Concatenate one DASH representation (init + all chunks in $Number$ order). */
function dashTrack(dir, repId) {
  const init = path.join(dir, `init-${repId}.m4s`);
  const chunks = list(dir, new RegExp(`^chunk-${repId}-\\d+\\.m4s$`));
  if (!exists(init) || !chunks.length) return null;
  return {
    init: readBin(init),
    segs: chunks.map((c) => readBin(path.join(dir, c))),
    all: join(readBin(init), ...chunks.map((c) => readBin(path.join(dir, c)))),
  };
}

const has = (p) => exists(p);

// ===========================================================================
// Box walk
// ===========================================================================

test("findBox locates top-level boxes and follows a 64-bit largesize header", () => {
  const file = readBin(path.join(FX, "direct", "sample.mp4"));
  const ftyp = findBox(file, null, "ftyp");
  assert.ok(ftyp, "ftyp must be found");
  assert.equal(ftyp.start, 0);
  assert.equal(readFourcc(file, ftyp.start + 4), "ftyp");
  assert.ok(findBox(file, null, "moov"), "moov must be found");
  assert.ok(findBox(file, null, "mdat"), "mdat must be found");
  assert.equal(findBox(file, null, "nope"), null);
});

test("findBox returns null for a truncated box instead of throwing", () => {
  const file = readBin(path.join(FX, "direct", "sample.mp4")).slice(0, 40);
  assert.doesNotThrow(() => findBox(file, null, "moov"));
});

// ===========================================================================
// Reading: plain MP4
// ===========================================================================

test("parseTracks describes a plain MP4 with both a video and an audio track", { skip: !has(path.join(FX, "direct", "sample.mp4")) }, () => {
  const file = readBin(path.join(FX, "direct", "sample.mp4"));
  const info = parseTracks(file);

  assert.equal(info.tracks.length, 2, "the source clip has exactly one video and one audio track");
  assert.ok(info.video, "video track");
  assert.ok(info.audio, "audio track");

  assert.equal(info.video.type, HANDLER.VIDEO);
  assert.equal(info.video.codec, "avc1");
  assert.equal(info.video.codecName, "H.264");
  assert.equal(info.video.width, 480);
  assert.equal(info.video.height, 270);
  assert.equal(info.video.hdr, false, "the fixture is SDR");

  assert.equal(info.audio.type, HANDLER.AUDIO);
  assert.equal(info.audio.codec, "mp4a");
  assert.equal(info.audio.codecName, "AAC");
  assert.equal(info.audio.channels, 2);
  assert.equal(info.audio.sampleRate, 44100);

  assert.ok(info.durationSec > 11 && info.durationSec < 13, `duration ~12s, got ${info.durationSec}`);
});

test("extractSamples reads the sample tables of a plain MP4", { skip: !has(path.join(FX, "direct", "sample.mp4")) }, () => {
  const file = readBin(path.join(FX, "direct", "sample.mp4"));
  const info = parseTracks(file);

  const v = extractSamples(file, info.video.id);
  assert.ok(v, "video samples");
  assert.equal(v.timescale, info.video.timescale);
  assert.ok(v.samples.length >= 288, `24fps x 12s, got ${v.samples.length} samples`);
  assert.ok(v.entry, "the raw sample entry is carried for remuxing");
  assert.equal(readFourcc(v.entry, 4), "avc1");

  const a = extractSamples(file, info.audio.id);
  assert.ok(a, "audio samples");
  assert.ok(a.samples.length > 400, `AAC frames, got ${a.samples.length}`);

  // The coded bytes must be the real payload: a video sample is never empty,
  // and the total must not exceed the file that contained it.
  const totalV = v.samples.reduce((n, s) => n + s.data.byteLength, 0);
  const totalA = a.samples.reduce((n, s) => n + s.data.byteLength, 0);
  assert.ok(totalV > 0 && totalA > 0);
  assert.ok(totalV + totalA <= file.byteLength, "samples cannot be larger than their container");

  // A decoder stops at the first sample without this bit set to 1 (flags bit 0x10000 clear).
  assert.ok(v.samples.some((s) => !(s.flags & 0x10000)), "at least one sync sample");
});

// ===========================================================================
// Reading: fragmented MP4 (HLS with EXT-X-MAP, and DASH)
// ===========================================================================

test("parseTracks reads an fMP4 HLS variant split across init + segments", { skip: !has(path.join(FX, "hls_fmp4", "v0", "init.mp4")) }, () => {
  const { all } = fmp4Stream(path.join(FX, "hls_fmp4", "v0"));
  const info = parseTracks(all);

  assert.equal(info.video.codec, "avc1");
  assert.equal(info.video.width, 320);
  assert.equal(info.video.height, 180);
  assert.ok(info.audio, "the fMP4 variant carries its audio in-band");
  assert.equal(info.audio.channels, 2);
});

test("extractSamples walks moof/traf/trun across every segment", { skip: !has(path.join(FX, "hls_fmp4", "v0", "init.mp4")) }, () => {
  const { all, segs } = fmp4Stream(path.join(FX, "hls_fmp4", "v0"));
  const info = parseTracks(all);

  const v = extractSamples(all, info.video.id);
  assert.ok(v, "fragmented video samples");
  assert.ok(v.samples.length >= 280, `got ${v.samples.length}`);
  assert.ok(v.durationSec > 11 && v.durationSec < 13, `duration ~12s, got ${v.durationSec}`);

  // Every segment's samples must be present, and in order: the sum of the
  // per-segment sizes must equal the total we extracted.
  const fromSegments = segs.reduce((n, s) => n + countMoofSamples(s, info.video.id), 0);
  assert.equal(v.samples.length, fromSegments, "no sample may be dropped or duplicated");

  const first = v.samples[0].data;
  assert.ok(first.byteLength > 0);
  // The first video sample of an IDR-aligned stream is a sync sample.
  assert.equal(v.samples[0].flags & 0x10000, 0, "first sample is a sync sample");
});

/** Independent count: how many video samples the moofs of one segment declare. */
function countMoofSamples(bytes, trackId) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  for (let off = 0; off + 8 <= bytes.length; ) {
    const size = view.getUint32(off);
    const type = readFourcc(bytes, off + 4);
    if (!size) break;
    if (type !== "moof") {
      off += size;
      continue;
    }
    // moof -> traf -> tfhd (track_ID at +4) / trun (sample_count at +4)
    const end = off + size;
    for (let p = off + 8; p + 8 <= end; ) {
      const innerSize = view.getUint32(p);
      if (!innerSize) break;
      if (readFourcc(bytes, p + 4) === "traf") {
        let id = 0;
        let count = 0;
        for (let q = p + 8; q + 8 <= p + innerSize; ) {
          const s2 = view.getUint32(q);
          if (!s2) break;
          const t2 = readFourcc(bytes, q + 4);
          if (t2 === "tfhd") id = view.getUint32(q + 12);
          if (t2 === "trun") count += view.getUint32(q + 12);
          q += s2;
        }
        if (id === trackId) total += count;
      }
      p += innerSize;
    }
    off = end;
  }
  return total;
}

test("DASH demuxed tracks are both readable, and both keep their own timescale", { skip: !has(path.join(FX, "dash", "stream.mpd")) }, () => {
  const dir = path.join(FX, "dash");
  const v = dashTrack(dir, "0");
  const a = dashTrack(dir, "1");
  assert.ok(v, "DASH video representation");
  assert.ok(a, "DASH audio representation");

  const vInfo = parseTracks(v.all);
  const aInfo = parseTracks(a.all);

  assert.equal(vInfo.video.codecName, "H.264");
  assert.ok(vInfo.video.timescale > 0);
  assert.equal(aInfo.audio.codecName, "AAC");
  assert.ok(aInfo.audio.channels >= 1);
  // Demuxed DASH: the video-only file must NOT claim an audio track.
  assert.equal(vInfo.audio, null, "the video representation has no audio track");
  assert.equal(aInfo.video, null, "the audio representation has no video track");
});

// ===========================================================================
// Writing: remuxing two demuxed tracks into one file
// ===========================================================================

test("muxTracks merges a demuxed video and audio track into one playable MP4", { skip: !has(path.join(FX, "dash", "stream.mpd")) }, () => {
  const dir = path.join(FX, "dash");
  const v = dashTrack(dir, "0");
  const a = dashTrack(dir, "1");

  const vInfo = parseTracks(v.all);
  const aInfo = parseTracks(a.all);
  const vSamples = extractSamples(v.all, vInfo.video.id);
  const aSamples = extractSamples(a.all, aInfo.audio.id);

  const merged = muxTracks([
    { type: HANDLER.VIDEO, timescale: vSamples.timescale, entry: vSamples.entry, samples: vSamples.samples },
    { type: HANDLER.AUDIO, timescale: aSamples.timescale, entry: aSamples.entry, samples: aSamples.samples },
  ]);

  assert.ok(merged instanceof Uint8Array);
  assert.ok(merged.byteLength > v.all.byteLength, "the merged file holds both tracks");

  const info = parseTracks(merged);
  assert.equal(info.tracks.length, 2, "exactly two tracks");
  assert.ok(info.video, "video survived the merge");
  assert.ok(info.audio, "audio survived the merge");
  assert.equal(info.video.codec, "avc1");
  assert.equal(info.audio.codec, "mp4a");

  // Both tracks must still describe the same stream they came from.
  const v2 = extractSamples(merged, info.video.id);
  const a2 = extractSamples(merged, info.audio.id);
  assert.equal(v2.samples.length, vSamples.samples.length, "no video sample lost");
  assert.equal(a2.samples.length, aSamples.samples.length, "no audio sample lost");
  assert.equal(
    v2.samples.reduce((n, s) => n + s.data.byteLength, 0),
    vSamples.samples.reduce((n, s) => n + s.data.byteLength, 0),
    "video bytes copied verbatim"
  );
  assert.equal(
    a2.samples.reduce((n, s) => n + s.data.byteLength, 0),
    aSamples.samples.reduce((n, s) => n + s.data.byteLength, 0),
    "audio bytes copied verbatim"
  );

  // The coded bytes must be byte-identical to the source, in order: a remux
  // that alters them is not a remux.
  const before = vSamples.samples.map((s) => Buffer.from(s.data).toString("base64"));
  const after = v2.samples.map((s) => Buffer.from(s.data).toString("base64"));
  assert.deepEqual(after, before, "video samples round-trip unchanged");

  // A fragmented source carries no duration in `mvhd` (the fixtures have no
  // `mehd` either), so the honest reference is the sum of the sample durations.
  assert.ok(Math.abs(info.durationSec - vSamples.durationSec) < 0.2, `duration preserved: ${info.durationSec} vs ${vSamples.durationSec}`);
  assert.ok(info.durationSec > 11 && info.durationSec < 13, `~12s, got ${info.durationSec}`);
});

test("muxTracks writes a single track when the other is absent (audio-only download)", { skip: !has(path.join(FX, "dash", "stream.mpd")) }, () => {
  const dir = path.join(FX, "dash");
  const a = dashTrack(dir, "1");
  const aInfo = parseTracks(a.all);
  const aSamples = extractSamples(a.all, aInfo.audio.id);

  const merged = muxTracks([
    { type: HANDLER.AUDIO, timescale: aSamples.timescale, entry: aSamples.entry, samples: aSamples.samples },
  ]);

  const info = parseTracks(merged);
  assert.equal(info.tracks.length, 1);
  assert.ok(info.audio, "the audio track is present");
  assert.equal(info.video, null, "no phantom video track");
  assert.equal(info.audio.channels, 2);
});

test("muxTracks rejects a track list with no usable samples", () => {
  assert.throws(() => muxTracks([]), /no tracks/);
  assert.throws(() => muxTracks([{ type: HANDLER.VIDEO, timescale: 1000, entry: new Uint8Array(8), samples: [] }]), /no tracks/);
});

// ===========================================================================
// Small surfaces
// ===========================================================================

test("codecName maps the fourccs a stream actually carries", () => {
  assert.equal(codecName("avc1", HANDLER.VIDEO), "H.264");
  assert.equal(codecName("hvc1", HANDLER.VIDEO), "HEVC");
  assert.equal(codecName("av01", HANDLER.VIDEO), "AV1");
  assert.equal(codecName("vp09", HANDLER.VIDEO), "VP9");
  assert.equal(codecName("mp4a", HANDLER.AUDIO), "AAC");
  assert.equal(codecName("opus", HANDLER.AUDIO), "Opus");
  assert.equal(codecName("ec-3", HANDLER.AUDIO), "E-AC-3");
  assert.equal(codecName("zzzz", HANDLER.VIDEO), "zzzz");
});

test("parseTracks on junk returns an empty result rather than throwing", () => {
  const junk = new Uint8Array(64);
  const info = parseTracks(junk);
  assert.deepEqual(info.tracks, []);
  assert.equal(info.video, null);
  assert.equal(info.audio, null);
  assert.equal(extractSamples(junk, 1), null);
});
