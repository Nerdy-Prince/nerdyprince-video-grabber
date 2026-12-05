// ---------------------------------------------------------------------------
// NerdyPrince preview watermark.
//
// Drawn over every preview the side panel shows. This is a PREVIEW overlay
// only: the downloaded file is never re-encoded in the browser, so nothing
// here touches the bytes the user saves. Burn-in for a saved file is done by
// tools/watermark.py with ffmpeg, using the same bundled font and the same
// geometry as HEIGHT_RATIO below, so the two agree.
//
// Everything is isolated in a shadow root: the host page's CSS cannot restyle
// the overlay and the overlay's CSS cannot leak into the host page.
// ---------------------------------------------------------------------------

const FONT_FILE = "lib/Inter-Variable.ttf";
const TEXT = "NerdyPrince";

/** Watermark cap height as a fraction of the video's height, per the brief. */
const HEIGHT_RATIO = 0.04;

/** Distance from the bottom-right corner, as a fraction of video height. */
const INSET_RATIO = 0.022;

const STYLE = `
  :host {
    position: absolute;
    inset: 0;
    pointer-events: none;
    display: block;
    contain: layout style;
  }
  .layer {
    position: absolute;
    right: 0;
    bottom: 0;
    pointer-events: none;
  }
  .mark {
    position: absolute;
    right: 0;
    bottom: 0;
    font-family: "Inter NP", system-ui, -apple-system, "Segoe UI", sans-serif;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: rgba(255, 255, 255, 0.7);
    -webkit-text-stroke: 1px rgba(0, 0, 0, 0.55);
    paint-order: stroke fill;
    text-shadow: 0 0 2px rgba(0, 0, 0, 0.35);
    white-space: nowrap;
    user-select: none;
    pointer-events: none;
    line-height: 1;
  }
`;

/**
 * Attach a watermark that tracks a video element's rendered box.
 *
 * The overlay lives inside the SAME positioned container as the video, so it
 * lands exactly over the picture (including letterboxing) rather than over the
 * element's padding box.
 *
 * @param {HTMLVideoElement} video
 * @param {object} [opts]
 * @returns {{destroy(): void, show(): void, hide(): void, refresh(): void}}
 */
export function attachWatermark(video, opts = {}) {
  const text = opts.text || TEXT;

  const container = ensurePositioned(video.parentElement || video);

  const host = document.createElement("div");
  host.setAttribute("part", "np-watermark");
  // Discoverable marker: the acceptance tests assert the overlay exists by this
  // attribute rather than by guessing at class names.
  host.dataset.npWatermark = "";
  // The host must not intercept pointer events intended for the player.
  host.style.cssText = "position:absolute;inset:0;pointer-events:none;";
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent =
    `@font-face{font-family:"Inter NP";src:url("${fontUrl()}") format("truetype");font-weight:100 900;font-display:block;}` +
    STYLE;

  const layer = document.createElement("div");
  layer.className = "layer";

  const mark = document.createElement("div");
  mark.className = "mark";
  mark.textContent = text;
  mark.setAttribute("aria-hidden", "true");

  layer.appendChild(mark);
  shadow.append(style, layer);
  container.appendChild(host);

  let destroyed = false;
  let visible = true;

  function layout() {
    if (destroyed) return;
    const vh = video.videoHeight || 0;
    const vw = video.videoWidth || 0;

    // Prefer the real media height. Before metadata arrives there is nothing
    // meaningful to scale against, so fall back to the element's box.
    const box = video.getBoundingClientRect();
    const renderHeight = displayedVideoHeight(video, vw, vh) || box.height || 0;
    if (renderHeight <= 0) return;

    const fontSize = Math.max(9, Math.round(renderHeight * HEIGHT_RATIO));
    const inset = Math.max(4, Math.round(renderHeight * INSET_RATIO));

    // Size the layer to the actual picture rectangle inside the element, so
    // the corner inset is measured from the video, not from black bars.
    const rect = pictureRect(video, box, vw, vh);
    layer.style.left = `${rect.left - box.left}px`;
    layer.style.top = `${rect.top - box.top}px`;
    layer.style.width = `${rect.width}px`;
    layer.style.height = `${rect.height}px`;

    mark.style.fontSize = `${fontSize}px`;
    mark.style.right = `${inset}px`;
    mark.style.bottom = `${inset}px`;
  }

  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(layout) : null;
  if (ro) ro.observe(video);

  video.addEventListener("loadedmetadata", layout);
  video.addEventListener("resize", layout);
  window.addEventListener("resize", layout);
  // fullscreenchange matters because the video is reparented to the top layer.
  document.addEventListener("fullscreenchange", layout);

  layout();

  return {
    refresh: layout,
    show() {
      visible = true;
      host.style.display = "";
      layout();
    },
    hide() {
      visible = false;
      host.style.display = "none";
    },
    get visible() {
      return visible;
    },
    destroy() {
      destroyed = true;
      if (ro) ro.disconnect();
      video.removeEventListener("loadedmetadata", layout);
      video.removeEventListener("resize", layout);
      window.removeEventListener("resize", layout);
      document.removeEventListener("fullscreenchange", layout);
      host.remove();
    },
  };
}

function fontUrl() {
  try {
    return chrome.runtime.getURL(FONT_FILE);
  } catch {
    // Running outside the extension (tests): a system fallback is fine.
    return "";
  }
}

function ensurePositioned(el) {
  const pos = getComputedStyle(el).position;
  if (pos === "static") el.style.position = "relative";
  return el;
}

/**
 * The height the picture actually occupies, accounting for the letterbox that
 * `object-fit: contain` (the default) introduces.
 */
function displayedVideoHeight(video, vw, vh) {
  if (!vw || !vh) return 0;
  const box = video.getBoundingClientRect();
  if (!box.width || !box.height) return 0;
  const fit = getComputedStyle(video).objectFit || "contain";
  if (fit === "fill") return box.height;
  if (fit === "cover") {
    // The picture overflows the box; the watermark should still sit inside
    // the visible area, which is the element's own box.
    return Math.min(box.height, (box.width * vh) / vw);
  }
  return Math.min(box.height, (box.width * vh) / vw);
}

/** The rectangle the picture occupies inside the element's box. */
function pictureRect(video, box, vw, vh) {
  if (!vw || !vh || !box.width || !box.height) {
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  }
  const fit = getComputedStyle(video).objectFit || "contain";
  if (fit === "fill") {
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  }

  const scale = fit === "cover" ? Math.max(box.width / vw, box.height / vh) : Math.min(box.width / vw, box.height / vh);
  const w = vw * scale;
  const h = vh * scale;
  return {
    left: box.left + (box.width - w) / 2,
    top: box.top + (box.height - h) / 2,
    width: Math.min(w, box.width),
    height: Math.min(h, box.height),
  };
}
