// ---------------------------------------------------------------------------
// DASH MPD parsing.
//
// Deliberately narrow, because a half-correct DASH implementation corrupts
// files silently. We support:
//   * type="static" only (anything else -> LIVE)
//   * no <ContentProtection>                (otherwise -> DRM)
//   * SegmentTemplate with $Number$ (the common VOD shape), either listed on
//     the AdaptationSet or overridden per Representation
//   * SegmentList with <SegmentURL media="...">
//
// Everything else throws UNSUPPORTED_FORMAT with the reason, which the panel
// shows verbatim.
//
// Pure module — no chrome.*, no DOM.
// ---------------------------------------------------------------------------

import { resolveUrl } from "./bytes.mjs";

/** Crude but sufficient attribute reader for a single XML element. */
function attrsOf(elementText) {
  const out = {};
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(elementText))) out[m[1]] = m[2];
  return out;
}

/** All top-level occurrences of <tag ...> or <tag ... /> in `text`. */
function elements(text, tag) {
  const out = [];
  const re = new RegExp(`<${tag}\\b([^>]*?)(/?)>`, "g");
  let m;
  while ((m = re.exec(text))) out.push({ attrs: attrsOf(m[1]), raw: m[0], selfClosing: m[2] === "/" });
  return out;
}

/** Return the inner text of the first <tag>…</tag>, or "". */
function innerOf(text, tag) {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`).exec(text);
  return m ? m[1] : "";
}

/** Parse an ISO-8601 duration (PT1H2M3.5S) into seconds. */
export function parseDuration(iso) {
  if (!iso) return 0;
  const m = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/i.exec(
    String(iso).trim()
  );
  if (!m) return 0;
  const [, y, mo, d, h, mi, s] = m;
  return (
    (parseInt(y || 0, 10) || 0) * 31536000 +
    (parseInt(mo || 0, 10) || 0) * 2592000 +
    (parseInt(d || 0, 10) || 0) * 86400 +
    (parseInt(h || 0, 10) || 0) * 3600 +
    (parseInt(mi || 0, 10) || 0) * 60 +
    (parseFloat(s || 0) || 0)
  );
}

/** Substitute DASH template identifiers. */
export function expandTemplate(template, { id = "", bandwidth = "", number, time, representationId }) {
  const repId = representationId != null ? representationId : id;
  return String(template)
    .replace(/\$RepresentationID\$/g, repId)
    .replace(/\$Bandwidth(?:%0(\d+)d)?\$/g, (_, pad) => (pad ? String(bandwidth).padStart(parseInt(pad, 10), "0") : String(bandwidth)))
    .replace(/\$Number(?:%0(\d+)d)?\$/g, (_, pad) => {
      const n = Number(number) || 0;
      return pad ? String(n).padStart(parseInt(pad, 10), "0") : String(n);
    })
    .replace(/\$Time(?:%0(\d+)d)?\$/g, (_, pad) => {
      const t = Number(time) || 0;
      return pad ? String(t).padStart(parseInt(pad, 10), "0") : String(t);
    })
    .replace(/\$\$/g, "$");
}

/** True when the MPD declares any form of content protection. */
export function mpdHasContentProtection(mpdText) {
  return /<ContentProtection\b/i.test(String(mpdText));
}

/**
 * Parse an MPD into a model:
 * {
 *   type, isStatic, duration, hasContentProtection,
 *   video: [{id, bandwidth, width, height, mimeType, codecs, segments:[urls], init}],
 *   audio: [...]
 * }
 * Throws on shapes we cannot honour.
 */
export function parseMpd(text, baseUrl) {
  const xml = String(text).replace(/^﻿/, "");

  const mpdOpen = /<MPD\b([^>]*)>/i.exec(xml);
  if (!mpdOpen) throw err("not a DASH manifest (no <MPD>)");
  const mpdAttrs = attrsOf(mpdOpen[1]);
  const type = (mpdAttrs.type || "static").toLowerCase();
  const isStatic = type === "static";
  const duration = parseDuration(mpdAttrs.mediaPresentationDuration);
  const hasContentProtection = mpdHasContentProtection(xml);

  const period = innerOf(xml, "Period");

  const video = [];
  const audio = [];

  const adaptationSets = [];
  {
    const re = /<AdaptationSet\b([^>]*?)(\/?)>/g;
    let m;
    while ((m = re.exec(period))) {
      const attrs = attrsOf(m[1]);
      // Grab the element's body up to the matching close for representation
      // discovery. Nested AdaptationSets do not occur in practice.
      const start = m.index + m[0].length;
      const end = period.indexOf("</AdaptationSet>", start);
      const body = end === -1 ? period.slice(start) : period.slice(start, end);
      adaptationSets.push({ attrs, body });
    }
  }

  for (const set of adaptationSets) {
    const contentType =
      (set.attrs.contentType || (set.attrs.mimeType || "").split("/")[0] || "").toLowerCase();
    const mimeType = set.attrs.mimeType || "";

    // SegmentTemplate can live on the AdaptationSet and be inherited.
    // NOTE: the representation bodies are slices of set.body, so any pattern
    // searched here also matches inside a Representation. DRM detection runs
    // earlier on the raw XML, so this does not lose protection information.
    const setTemplate = elements(set.body, "SegmentTemplate")[0]?.attrs || null;
    const setList = elements(set.body, "SegmentList")[0] || null;

    const reps = [];
    {
      const re = /<Representation\b([^>]*?)(\/?)>/g;
      let m;
      while ((m = re.exec(set.body))) {
        const attrs = attrsOf(m[1]);
        const start = m.index + m[0].length;
        const end = set.body.indexOf("</Representation>", start);
        const body = end === -1 ? set.body.slice(start) : set.body.slice(start, end);
        reps.push({ attrs, body });
      }
    }

    for (const rep of reps) {
      const template = elements(rep.body, "SegmentTemplate")[0]?.attrs || setTemplate;
      const list = elements(rep.body, "SegmentList")[0] || setList;
      const baseUrlEl = /<BaseURL[^>]*>([^<]*)<\/BaseURL>/.exec(rep.body);
      const repBase = baseUrlEl ? resolveUrl(baseUrl, baseUrlEl[1].trim()) : baseUrl;

      const repId = rep.attrs.id != null ? rep.attrs.id : "";
      const bandwidth = parseInt(rep.attrs.bandwidth || "0", 10) || 0;

      const entry = {
        id: repId,
        bandwidth,
        width: parseInt(rep.attrs.width || set.attrs.width || "0", 10) || 0,
        height: parseInt(rep.attrs.height || set.attrs.height || "0", 10) || 0,
        mimeType: rep.attrs.mimeType || mimeType,
        codecs: rep.attrs.codecs || set.attrs.codecs || "",
        base: repBase,
        init: null,
        segments: [],
      };

      if (template) {
        const timescale = Number(template.timescale || 1) || 1;
        const segDuration = Number(template.duration || 0);
        const startNumber = Number(template.startNumber || 1) || 1;
        if (!template.media) throw err("SegmentTemplate without a media pattern");
        if (!segDuration) throw err("SegmentTemplate without a duration (SegmentTimeline is not supported)");

        if (template.initialization) {
          entry.init = resolveUrl(
            repBase,
            expandTemplate(template.initialization, { id: repId, bandwidth, number: startNumber })
          );
        }

        // Segment count from the presentation duration (or the period's).
        const totalSeconds = duration || 0;
        const count = totalSeconds > 0 ? Math.ceil(totalSeconds / (segDuration / timescale)) : 0;
        if (!count) throw err("cannot determine the segment count (no mediaPresentationDuration)");

        for (let n = 0; n < count; n++) {
          const number = startNumber + n;
          entry.segments.push(
            resolveUrl(repBase, expandTemplate(template.media, { id: repId, bandwidth, number, time: n * segDuration }))
          );
        }
      } else if (list) {
        if (list.attrs.initialization) {
          // SegmentList uses <Initialization sourceURL="...">
          entry.init = resolveUrl(repBase, list.attrs.initialization);
        }
        const children = elements(list.raw + (list.selfClosing ? "" : "<x>"), "SegmentURL");
        // Also catch the nested form, which the regex above may miss.
        const nested = elements(innerOf(list.raw, "SegmentList"), "SegmentURL");
        const all = [...children, ...nested];
        for (const c of all) {
          if (c.attrs.media) entry.segments.push(resolveUrl(repBase, c.attrs.media));
        }
        if (!entry.segments.length) throw err("SegmentList without SegmentURL media entries");
      } else {
        // SegmentBase / single-file representations are not supported: the
        // SIDX index would have to be parsed to slice the file safely.
        throw err("only SegmentTemplate($Number$) and SegmentList manifests are supported");
      }

      if (entry.segments.length) {
        if (contentType === "audio") audio.push(entry);
        else video.push(entry);
      }
    }
  }

  if (!video.length && !audio.length) throw err("manifest declares no usable representations");

  return { type, isStatic, duration, hasContentProtection, video, audio, warnings: [] };
}

function err(message) {
  const e = new Error(message);
  e.code = "UNSUPPORTED_FORMAT";
  return e;
}

/** Highest-bandwidth representation, mirroring the HLS rule. */
export function pickBestRepresentation(reps) {
  if (!reps || !reps.length) return null;
  return reps.reduce((best, r) => {
    if (r.bandwidth !== best.bandwidth) return r.bandwidth > best.bandwidth ? r : best;
    return r.width * r.height > best.width * best.height ? r : best;
  });
}

/** The engine's segment shape, built from a representation's URL list. */
function trackSegments(urls) {
  return urls.map((uri, index) => ({ index, sequence: index, uri, duration: 0, key: null }));
}

function variantOf(rep) {
  return { bandwidth: rep.bandwidth, width: rep.width, height: rep.height, codecs: rep.codecs, name: rep.id };
}

/**
 * Turn a parsed MPD into the download plan the engine executes.
 *
 * DASH keeps audio in its own adaptation set, so a video-only result would
 * quietly drop the soundtrack. Both representations are fMP4 by construction,
 * which is exactly what the remuxer needs, so the plan carries the audio as a
 * sub-track and lets `runMerged` join them.
 *
 * Pure — no network, no chrome.*. Returns null when the manifest has no video.
 */
export function buildDashPlan(mpd, { videoRep = null, audioRep = null } = {}) {
  const video = videoRep || pickBestRepresentation(mpd.video);
  if (!video || !video.segments.length || !video.init) return null;

  const plan = {
    variant: variantOf(video),
    init: [video.init],
    keyBytes: {},
    segments: trackSegments(video.segments),
    format: "mp4",
    duration: mpd.duration,
    kind: "video",
    live: false,
  };

  const audio = audioRep || pickBestRepresentation(mpd.audio);
  if (audio && audio.init && audio.segments.length) {
    plan.audio = {
      variant: variantOf(audio),
      init: [audio.init],
      segments: trackSegments(audio.segments),
      format: "mp4",
      duration: mpd.duration,
      kind: "audio",
    };
    plan.mergeable = true;
  } else if (audio) {
    plan.mergeSkipReason = "dash-audio-init-missing";
  }

  return plan;
}
