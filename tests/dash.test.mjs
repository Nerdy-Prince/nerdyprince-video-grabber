// ---------------------------------------------------------------------------
// DASH parsing + refusal tests.
//
// Run: node --test tests/dash.test.mjs
// ---------------------------------------------------------------------------

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseMpd, parseDuration, expandTemplate, pickBestRepresentation, mpdHasContentProtection, buildDashPlan } from "../core/dash.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(__dirname, "fixtures");
const read = (p) => fs.readFileSync(p, "utf8");

const BASE = "http://127.0.0.1:8099/dash/stream.mpd";

test("parseDuration handles ISO-8601 media durations", () => {
  assert.equal(parseDuration("PT12.0S"), 12);
  assert.equal(parseDuration("PT1H2M3.5S"), 3723.5);
  assert.equal(parseDuration("PT0.5S"), 0.5);
  assert.equal(parseDuration(""), 0);
});

test("expandTemplate substitutes RepresentationID, Bandwidth, Number with padding", () => {
  assert.equal(
    expandTemplate("chunk-$RepresentationID$-$Number%05d$.m4s", { id: "0", number: 3 }),
    "chunk-0-00003.m4s"
  );
  assert.equal(expandTemplate("$RepresentationID$/$Bandwidth$/i.mp4", { id: "v", bandwidth: 400000 }), "v/400000/i.mp4");
  assert.equal(expandTemplate("a$$b", {}), "a$b");
});

test("static MPD expands into init + numbered segments per representation", () => {
  const m = parseMpd(read(path.join(FX, "dash", "stream.mpd")), BASE);

  assert.equal(m.isStatic, true);
  assert.equal(m.hasContentProtection, false);
  assert.equal(m.video.length, 1, "one video representation");
  assert.ok(m.audio.length >= 1, "the audio adaptation set is discovered too");

  const v = m.video[0];
  assert.equal(v.width, 480);
  assert.equal(v.height, 270);
  assert.equal(v.init, "http://127.0.0.1:8099/dash/init-0.m4s");
  assert.equal(v.segments.length, 6, "12s / 2s segments");
  assert.equal(v.segments[0], "http://127.0.0.1:8099/dash/chunk-0-00001.m4s");
  assert.equal(v.segments[5], "http://127.0.0.1:8099/dash/chunk-0-00006.m4s");
});

test("DASH with ContentProtection is detected before any download is attempted", () => {
  const text = read(path.join(FX, "drm_dash", "stream.mpd"));
  assert.equal(mpdHasContentProtection(text), true);
  // This manifest is also SegmentBase-shaped, which we refuse independently.
  // Either way the outcome is the same: the job must not download anything.
  assert.throws(
    () => parseMpd(text, "http://127.0.0.1:8099/drm_dash/stream.mpd"),
    /only SegmentTemplate/
  );
});

test("a SegmentTemplate MPD carrying ContentProtection parses but is flagged DRM", () => {
  // A protected manifest with an otherwise supported shape: parsing must
  // succeed so the UI can explain it, with hasContentProtection set.
  const text = `<MPD type="static" mediaPresentationDuration="PT4S"><Period>
    <AdaptationSet mimeType="video/mp4">
      <ContentProtection schemeIdUri="urn:uuid:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED"/>
      <Representation id="v" bandwidth="1000" width="640" height="360">
        <SegmentTemplate timescale="1" duration="2" startNumber="1"
          initialization="init-$RepresentationID$.m4s" media="chunk-$RepresentationID$-$Number$.m4s"/>
      </Representation>
    </AdaptationSet></Period></MPD>`;
  const m = parseMpd(text, "http://x/a.mpd");
  assert.equal(m.hasContentProtection, true);
  assert.equal(m.video[0].segments.length, 2);
});

test("SegmentBase-only MPDs are refused with a reason rather than mis-downloaded", () => {
  const text = `<MPD type="static" mediaPresentationDuration="PT4S"><Period>
    <AdaptationSet mimeType="video/mp4"><Representation id="v" bandwidth="1000">
      <BaseURL>v.mp4</BaseURL>
      <SegmentBase indexRange="0-100"><Initialization range="0-50"/></SegmentBase>
    </Representation></AdaptationSet></Period></MPD>`;
  assert.throws(() => parseMpd(text, "http://x/a.mpd"), /only SegmentTemplate/);
});

test("a SegmentTimeline MPD is refused explicitly", () => {
  const text = `<MPD type="static" mediaPresentationDuration="PT4S"><Period>
    <AdaptationSet mimeType="video/mp4"><Representation id="v" bandwidth="1000">
      <SegmentTemplate media="$Number$.m4s"><SegmentTimeline><S t="0" d="100" r="3"/></SegmentTimeline></SegmentTemplate>
    </Representation></AdaptationSet></Period></MPD>`;
  assert.throws(() => parseMpd(text, "http://x/a.mpd"), /SegmentTimeline is not supported/);
});

test("pickBestRepresentation follows bandwidth then resolution", () => {
  const reps = [
    { id: "a", bandwidth: 100, width: 1920, height: 1080 },
    { id: "b", bandwidth: 500, width: 640, height: 360 },
    { id: "c", bandwidth: 500, width: 1280, height: 720 },
  ];
  assert.equal(pickBestRepresentation(reps).id, "c");
  assert.equal(pickBestRepresentation([]), null);
});

// ===========================================================================
// MPD -> download plan (video + audio adaptation sets)
// ===========================================================================

test("buildDashPlan carries the audio adaptation set as a mergeable sub-track", () => {
  const mpd = parseMpd(read(path.join(FX, "dash", "stream.mpd")), BASE);
  const plan = buildDashPlan(mpd);

  assert.equal(plan.format, "mp4", "DASH representations are fMP4");
  assert.equal(plan.kind, "video");
  assert.equal(plan.live, false);
  assert.equal(plan.mergeable, true, "two fMP4 tracks can be remuxed");
  assert.equal(plan.mergeSkipReason, undefined);
  assert.equal(plan.init.length, 1);
  assert.equal(plan.segments.length, 6);
  assert.equal(plan.segments[0].uri, "http://127.0.0.1:8099/dash/chunk-0-00001.m4s");
  assert.equal(plan.variant.width, 480);
  assert.equal(plan.variant.height, 270);
  assert.equal(plan.variant.bandwidth, 400000);

  assert.ok(plan.audio, "a silent download is the bug this prevents");
  assert.equal(plan.audio.kind, "audio");
  assert.equal(plan.audio.format, "mp4");
  assert.equal(plan.audio.init[0], "http://127.0.0.1:8099/dash/init-1.m4s");
  assert.equal(plan.audio.segments.length, 6);
  assert.equal(plan.audio.variant.codecs, "mp4a.40.2");
});

test("buildDashPlan refuses a manifest with no usable video representation", () => {
  assert.equal(buildDashPlan({ video: [], audio: [], duration: 5 }), null);
  // A representation without an initialization segment cannot be assembled.
  assert.equal(buildDashPlan({ video: [{ id: "v", segments: ["a.m4s"] }], audio: [], duration: 5 }), null);
  assert.equal(buildDashPlan({ video: [{ id: "v", init: "i.m4s", segments: [] }], audio: [], duration: 5 }), null);
});

test("buildDashPlan keeps the video track and explains a missing audio init", () => {
  const mpd = {
    duration: 4,
    video: [{ id: "0", bandwidth: 1000, width: 640, height: 360, init: "init-0.m4s", segments: ["a.m4s", "b.m4s"] }],
    audio: [{ id: "1", bandwidth: 100, init: null, segments: ["c.m4s"] }],
  };
  const plan = buildDashPlan(mpd);

  assert.ok(plan);
  assert.equal(plan.audio, undefined, "an unassemblable audio track is not offered as one");
  assert.equal(plan.mergeable, undefined);
  assert.equal(plan.mergeSkipReason, "dash-audio-init-missing");
});

test("buildDashPlan honours an explicitly chosen representation", () => {
  const mpd = {
    duration: 4,
    video: [
      { id: "low", bandwidth: 100, width: 320, height: 180, init: "i-low.m4s", segments: ["l.m4s"] },
      { id: "high", bandwidth: 900, width: 1920, height: 1080, init: "i-high.m4s", segments: ["h1.m4s", "h2.m4s"] },
    ],
    audio: [],
  };
  assert.equal(buildDashPlan(mpd).variant.name, "high");
  assert.equal(buildDashPlan(mpd, { videoRep: mpd.video[0] }).variant.name, "low");
});
