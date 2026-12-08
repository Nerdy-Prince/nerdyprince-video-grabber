# Magpie — Video & Stream Grabber — Changelog

All notable changes are recorded here, newest first.
Format loosely follows [Keep a Changelog](https://keepachangelog.com/).

## 3.0.0 — 2026-12-08 — Magpie

Renamed from *NerdyPrince Video Grabber* to **Magpie**; interface rebuilt; a set of
correctness bugs fixed and locked by tests.

### Fixed
- **Lost download completion.** The download→job handoff lived in an in-memory map, so a
  service-worker eviction during a download left the job stuck on `finalizing`. The mapping is
  now persisted in `storage.session` and reconciled on every wake.
- **DNR rule-id collision after a service-worker restart.** The counter reset to 1 while session
  rules persisted, so `addRules` rejected the batch and the media fetch lost its Referer. The
  counter is now seeded past any existing rule.
- **Split-audio resume collision.** Video and audio segment indices were written to the same
  map, so an audio index overwrote the video index; audio resume was always empty. Both are now
  namespaced end to end.
- **A stalled response body never timed out** — the timeout covered headers only. Every body
  read now has an idle ceiling.
- **An injected `fetch` was silently ignored**, so the tests hit the real network.
- **A failed segment did not stop the pool**; it drained the remaining queue first.
- **The OPFS sidecar was rewritten in full per write** (O(n²) JSON); now debounced.
- Detection: shadow roots are observed for late media; DRM poll timers stop when their element
  leaves the DOM; reported/timing sets are bounded; the `sendMessage` rejection is caught.

### Changed
- **New interface — “Aviary”.** Deep-space shell, one iridescent feather accent, glassy cards, a
  live spectral rail. New token set; light and dark themes.
- **Manifest tightened:** removed the over-broad `web_accessible_resources`; dropped the
  redundant `activeTab`; added the 32px icon; correct CSP.
- **Accessibility:** the preview is a `role="dialog"` with focus return; job rails are
  `role="progressbar"`; non-previewable peeks leave the tab order; the scan summary is a live
  region.
- **Performance:** row interaction is delegated once to the list instead of six listeners per
  row.
- The internal OPFS root is now `magpie` (was `videograbber`).

### Added
- `.github/workflows/ci.yml`: lint + unit tests on push and PR.
- `tools/lint.mjs`: syntax, extension-list drift, manifest, and MV3 (no remote code/eval).
- `tests/store.test.mjs` (real OPFS store via a Filesystem shim), `tests/drm.test.mjs`
  (DRM classification, manifest, DNR restart-safety, handoff persistence),
  `tests/hardening.test.mjs` (timeouts, injected fetch, fast-fail, torn tail).
- Test count: **137** (was 110).

---

## 2.1.0 — 2026-11-18 — Signal Deck

Side panel, live HLS recording, audio merging. See the git tag `v2.1.0` for the full note.
