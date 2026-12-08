# NerdyPrince Video Grabber

<p align="center">
  <a href="https://github.com/Nerdy-Prince/nerdyprince-video-grabber/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/Nerdy-Prince/nerdyprince-video-grabber?style=flat-square&color=a67bff"></a>
  <a href="https://github.com/Nerdy-Prince/nerdyprince-video-grabber/network/members"><img alt="Forks" src="https://img.shields.io/github/forks/Nerdy-Prince/nerdyprince-video-grabber?style=flat-square&color=5b8cff"></a>
  <a href="https://github.com/Nerdy-Prince/nerdyprince-video-grabber/blob/main/LICENSE"><img alt="License" src="https://img.shields.io/github/license/Nerdy-Prince/nerdyprince-video-grabber?style=flat-square&color=ffd98a"></a>
  <img alt="Manifest" src="https://img.shields.io/badge/Manifest-V3-9b6bff?style=flat-square">
  <img alt="Chrome" src="https://img.shields.io/badge/Chrome-116%2B-57d999?style=flat-square">
  <a href="https://github.com/Nerdy-Prince"><img alt="Author" src="https://img.shields.io/badge/by-Nerdy%20Prince-ffcf6b?style=flat-square"></a>
  <a href="https://x.com/Nerdy_Prince1"><img alt="X" src="https://img.shields.io/badge/X-%40Nerdy_Prince1-000000?style=flat-square&logo=x&logoColor=white"></a>
</p>

## English

Scan any page for video files and streams, download them for real and verified (direct, HLS with AES-128, static DASH with audio muxing), **record live HLS streams**, a Persian side panel with the “Signal Deck” theme, a small muted preview on hover, a full player room, NerdyPrince watermark, and jobs that survive closing the panel or restarting the browser.

> v1.x was an MSE/popup recorder that was fully removed in the 2.0.0 rewrite. Everything below describes only the current version.

**Made by [Nerdy Prince](https://github.com/Nerdy-Prince)** · **X: [@Nerdy_Prince1](https://x.com/Nerdy_Prince1)** · **Repo: [nerdyprince-video-grabber](https://github.com/Nerdy-Prince/nerdyprince-video-grabber)**

### 📸 Panel preview

| Downloads panel | Settings |
|:--:|:--:|
| ![panel](docs/panel.png) | ![settings](docs/settings.png) |

### Install (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick the project folder.
4. Click the extension icon to open the **side panel** (Chrome 116+).

All libraries are bundled: `lib/hls.min.js` (HLS playback and TS preview), `lib/Vazirmatn-Variable.woff2` (UI font, OFL licence in `lib/Vazirmatn-OFL.txt`), `lib/Inter-Variable.ttf` (watermark font, OFL), `lib/watermark.js`. No remote code and no `eval` is used (an MV3 requirement).

### Architecture

| Part | File | Role |
|---|---|---|
| Service worker | `background.js` | Coordination, state persistence, `chrome.downloads`, Referer rules |
| Detection | `content/detect.js` | `<video>/<audio>/<source>`, late insertion, open shadow roots, iframes, Resource Timing, JSON-LD, meta, tree walking, DRM signals |
| Classification | `core/classify.mjs` | **The single source of truth** for extensions/Content-Type/kind; the three other regexes are built from it |
| Engine | `core/*.mjs` | Playlist and MPD parsing, AES-128, a pure-JS muxer, structural verification, the job state machine, retry |
| Download | `offscreen/worker.mjs` + `offscreen/opfs-store.mjs` | **The only** place network downloads happen; immediate writes to OPFS |
| UI | `ui/panel.html/.css/.mjs` | Side panel: list, quality, progress, preview, live recording, Resume |
| Player | `ui/player.mjs/.css` | The player room (`.npp-*`): transport, timecode, segment bar, speed, PiP, fullscreen |
| Theme | `ui/tokens.css` | Colour/spacing/radius/motion tokens — light and dark themes |

Why offscreen: a popup and a panel are destroyed when closed, and the service worker is evicted after ~30s idle. Download work lives in an offscreen document and the panel keeps no work of its own.

### Detection

- `<video>/<audio>/<source>` elements and late insertion (MutationObserver, 8 passes over 1.2s)
- iframes (`all_frames: true`); each item records its `frameId`
- Open shadow roots, recursively
- `performance.getEntriesByType("resource")`, JSON-LD, `og:`/`twitter:`, and a bounded DOM-tree walk
- `chrome.webRequest` for observation only, with a filter derived from `MEDIA_EXT_PATTERN`
- **The extension list lives in one place:** `m3u8`, `mpd` and 18 direct extensions (`mp4 m4v webm mkv mov ts m4s ogv flv 3gp mp3 m4a aac ogg oga opus wav flac`). `background.js` and `content/detect.js` have no hand-written regexes of their own, and a drift test locks this down.
- `blob:` is never offered for download; the real source is extracted from observed requests
- DRM signals: a `requestMediaKeySystemAccess` hook, `HTMLMediaElement.setMediaKeys`, a Widevine/PlayReady search, `data-drm`/`encrypted`, and a direct `DRM_SIGNAL` from the content script

Every item: `id, tabId, frameId, pageUrl, url, kind (direct|hls|dash|unresolved), variants, duration, drm, isLive, audioOnly, sources, status`.

### Download

- **Direct file:** a Range request when `Accept-Ranges: bytes`; byte comparison against `Content-Length`/`Content-Range`, and a re-request for only the missing range (`RANGE_MISMATCH`).
- **HLS:** master parsing, variant selection, media playlist, `EXT-X-MAP`, `EXT-X-KEY` with inheritance, and `EXT-X-MEDIA:TYPE=AUDIO` groups that open into a secondary audio plan.
- **AES-128:** only with the default `KEYFORMAT` (identity). The IV comes from the attribute, otherwise the media sequence number as a 128-bit big-endian value; decryption with WebCrypto.
- **DASH:** static MPDs only, without `ContentProtection` (no `SegmentTimeline` or `SegmentBase`). `SegmentTemplate`/`SegmentList` are supported, and when audio and video are in two separate AdaptationSets both are downloaded and merged into one MP4 with the built-in muxer.
- **Muxing:** only when both tracks are fMP4. If the second track is MPEG-TS it is skipped with the reason `ts-tracks`; a merge failure is reported and the video stays intact. There is no re-encode and no canvas/MediaRecorder on the output path.
- **Stream to disk:** every segment is written to OPFS immediately; the full file is never held in RAM.
- **Verify before delivery:** every segment must be 200/206, TS size divisible by 188 with `0x47` on the boundaries, MP4 must parse and contain `moov` (along with `mdat`/`moof`). Only after verification is the blob handed from OPFS to `chrome.downloads`, and it is released on `complete`/`interrupted`.
- **File name and destination:** the name is built from the element's title and the real output extension, and the extension is not repeated (`sample.mp4`, not `sample.mp4.mp4`). The chosen folder keeps its nesting (`Videos/NerdyPrince`) and every part is sanitized separately, so `..` cannot escape the download folder and the 80-character path cap still holds.
- **Quality:** the highest variant by default (highest `BANDWIDTH`, then `RESOLUTION`); the user can pick any variant.
- **Concurrency and retry:** 1 to 8 parallel segments (4 by default) written in index order; a 20s timeout per request, up to 4 tries with exponential backoff + full jitter, and respect for `Retry-After` on 429/503.
- **Referer/Origin:** when the host needs it, a `declarativeNetRequest` session rule scoped to that job is created and removed when the job ends.

### Live HLS recording

A playlist without `EXT-X-ENDLIST` is no longer rejected:

- **Simple download** is a “snapshot” of the current window and yields one complete, verified file.
- **Live recording** (the “Record live” button on live HLS rows) runs until the stream ends: segments are identified by `EXT-X-MEDIA-SEQUENCE` and duplicates are avoided, so the sliding window does not corrupt the result.
- Stopping is reported with a `stopReason`: `endlist`, `aborted`, `maxDuration`, `maxBytes`, `maxMs` or `unknown`.
- User caps in Settings: recording duration 0 to 600s (0 = unlimited) and a size cap; an absolute time cap of 6 hours. A live recording never Resumes (the playlist window has moved and continuing would corrupt the file).

### Errors and resume

States: `queued → resolving → downloading → verifying → finalizing → done|failed|paused|interrupted|unsupported`. Every transition is written to storage; an illegal transition throws.

14 error codes: `HTTP_403`, `HTTP_404`, `HTTP_429`, `HTTP_500`, `TIMEOUT`, `SEGMENT_MISSING`, `KEY_FETCH_FAILED`, `VERIFY_FAILED`, `DRM`, `LIVE`, `UNSUPPORTED_FORMAT`, `RANGE_MISMATCH`, `NETWORK`, `CANCELLED` — each is translated into Persian in the panel and shown with a Retry button.

- Resume continues from the failed segment, not from zero; a completed segment is never fetched twice.
- A user stop moves the job to `paused` and it can continue later with Resume.
- On 403/410 (expired signed URL): detection is re-run on the same tab and the failed segment is tried once more.

### Lifecycle

- Jobs live in `chrome.storage.local`, and each tab's scan results in `chrome.storage.session`.
- On startup/install/every wake, the service worker rebuilds jobs and reconciles them with `chrome.downloads.search`.
- The panel renders from storage and listens to `storage.onChanged`; reopening it shows the same list without re-scanning.
- A job that was running when the extension shut down becomes `interrupted` and continues with Resume from the saved progress and the partial OPFS file. What counts as “already written” is the file itself, not a progress counter: write order is recorded in a side journal, a half-written tail is truncated before continuing, and no segment is written twice.
- A job only becomes `done` when `downloads.onChanged` confirms `complete`.

### User interface — “Signal Deck”

The panel is Persian and right-to-left; machine numbers (size, percent, timecode, resolution, bitrate) stay Latin, while prose uses Persian digits. All colours come from `ui/tokens.css` (warm dark as the default, a paper light theme) and the panel and player classes never overlap.

- **Item row:** a kind/quality badge, a variant selector for HLS, and buttons that appear on hover/focus (a touch of Chrome).
- **Small preview (peek):** the window never falls on its own row's button bar — neither on the download button nor the other controls. It first sits fully below the bar (with an 8px gap), and if there is no room, fully above it; so the path to download is always open, and it is confirmed at that instant that the element under the pointer is the download button itself. When the pointer enters any control of the row, the window closes immediately; and if the pointer leaves the row, the geometry guard closes it and the window does not come back under the departed pointer. A 112×63 tile (16:9) sits next to the download button and plays muted on hover or focus. The tile writes no text on itself: mutedness is guaranteed by the `muted` attribute, not a label — and no tooltip or chip lands on the window, because the window should only be an image. So that the mouse crossing the list does not start a pointless download, playback begins 200ms after the mouse stops and is cleared on mouse-out (or after a 180ms grace). The live window grows into a real 320×180 window (cap 320, floor 228, always 16:9): its size is computed from the scroll box width and its position is pinned with `position: fixed` and pixel coordinates inside that box, so no edge is clipped and the button bar does not move (the growth starts with FLIP from the tile itself). It is not built for audio, DRM or DASH rows. If the row is near the bottom edge of the viewport, the window is clamped inside the panel's “view band” — the intersection of the viewport with the scroll box, minus the sticky top bar and status bar — so the window never falls under the status bar or out of view; in that case it may stand up to ~130px above the row centre (measured on the last row: the window bottom is 10px above the band bottom).
- **Uninterrupted peek playback:** previously `play()` was requested only once, before data arrived; if the browser left that request pending, the window stayed open with no moving frame. Now the `loadeddata` and `canplay` events ask for `play()` again. Measured with a real pointer on the `sample.mp4` row: window at 140 and first frame at 272ms.
- **Player room:** a large preview in a full player — a dark scrim, a film-perforation bar, transport with a mono timecode, a bar of recorded segments, speed selection, PiP, fullscreen and keyboard shortcuts. Escape only closes when you are not in fullscreen. The transport layout reacts to the panel width with a container query (not the window width) and the time bubble at both ends of the bar is clipped inside the frame. Preview of a finished local file (OPFS) is remuxed without a worker, on the main thread — the bytes are already in memory and a worker is just an extra resource that can start late — while network playlists keep their own worker.
- **Job progress:** a rail with percent, speed, ETA and segment ticks; Pause/Resume/Cancel/Open/Reveal/Retry/Remove buttons and a preview of the finished file. A live recording has no fixed length, so instead of a fake percent its bar is shown as a moving band, and only while the recording is in progress (it stays still with prefers-reduced-motion). A failed row writes the reason (code and technical message) and “Retry” continues from the same point; if the error is an expired address, the service worker fetches a fresh one itself once — that once and not in a loop — and if that also fails, the final reason stays on the row.
- **A downloads list that does not pile up:** finished jobs do not clutter the list. Always visible: running, paused, interrupted and failed jobs; of finished jobs only the newest 6 remain and the rest hide behind a “History (N)” button (with `aria-pressed` and saved state). “Clear finished” clears both the list and their OPFS files.
- **File retention:** raw bytes of running/paused/interrupted jobs and the last 6 finished jobs are kept; files of failed, unsupported and orphaned jobs are deleted so the OPFS share does not grow pointlessly. Side effect: over long runs, preview of old jobs goes over the network (manifest + a few segments, capped at 8 MB) while fresh jobs come from disk.
- **Layout and scroll:** the downloads list is an independent group below the detection list. When a job starts, if the head of the downloads group is out of the box, the panel brings it into view — without animation, so it does not race the next click. The top bar and status bar stay sticky and the panel document itself scrolls.
- **Empty and loading states:** skeletons have the shape of the final row; each group has its own empty message.
- The **NerdyPrince** signature at the bottom of the panel, and “Designed by NerdyPrince” in the source header.

### Preview and watermark

- A direct MP4/WebM plays from its own URL; if not, from the finished download.
- Finished downloads play from OPFS with `URL.createObjectURL` **inside the panel** (only URLs the panel itself created are released).
- HLS with the bundled hls.js. MPEG-TS output also plays through hls.js with a synthetic single-segment playlist: Chrome does not play a TS file directly from `blob:` (`MediaError` 4).
- A DRM item: the preview button is disabled and the reason (“DRM prevents download”) is written in the player room.

Preview overlay: the text **NerdyPrince**, the Inter font (OFL, bundled), bottom-right, white at 70% opacity with a 1px dark border, about 4% of the video height, `pointer-events: none`.

The downloaded file is **never re-encoded**. To burn the text onto the file itself, a local script:

```bash
python tools/watermark.py "path/to/video.mp4"
```

The output is `video_NerdyPrince.mp4`: libx264 at CRF 18 in the source resolution, audio copied. If ffmpeg is not on PATH, it prints the install command and exits with code 2.

### Limitations

- **DRM is not bypassed.** EME content (Widevine/PlayReady/FairPlay) is neither recorded, decrypted nor key-fetched; the licence server is never called. Such an item is reported as `unsupported: DRM` with a reason — it never fails silently.
- Encryption stronger than AES-128 (such as `SAMPLE-AES` or a non-identity `KEYFORMAT`) falls into the DRM bucket.
- DASH is static and unencrypted only, without `SegmentTimeline`/`SegmentBase`.
- Live recording is HLS only; a half-finished recording cannot be resumed.
- Audio muxing requires fMP4 in both tracks; a TS+TS mix only yields video (with the reason stated).
- Scattered segments on long HLS/MSE pages can appear as separate rows (a deliberate decision: lying about the source is worse than clutter).

### Tests

```bash
npm test              # 110 unit tests: playlists, variant, AES-128, TS/MP4 checks, mux, state machine, classification, live recording
npm run test:smoke    # really load the extension in Chrome and create the offscreen document
npm run test:acceptance   # 95 checks in Chrome for Testing 155
npm run fixtures      # rebuild the fixtures
```

`npm run test:e2e` runs both back to back. The local fixture server serves: HLS with TS and fMP4, AES-128 with IV and with sequence number, direct with Range, a server that drops one segment once, a server that 403s once, DRM, DASH, DASH with separate audio, HLS with separate audio, a live sliding window, and pages with iframe, shadow root and MSE.

### Legal note

This tool only detects and downloads accessible video resources. Responsibility for respecting copyright and each site's rules lies with the user.

---

<div align="center">

Built with NP Developer · by <a href="https://github.com/Nerdy-Prince">Nerdy Prince</a> · <a href="https://x.com/Nerdy_Prince1">𝕏 @Nerdy_Prince1</a>

</div>

---

## فارسی

اسکن هر صفحه برای فایل‌ها و استریم‌های ویدیویی، دانلود واقعی و تأییدشده (مستقیم، HLS با AES-128، DASH ایستا با ادغام صدا)، **ضبط جریان زندهٔ HLS**، پنل کناری فارسی با تم «Signal Deck»، پیش‌نمایش کوچک بی‌صدا روی هاور، اتاق نمایش حرفه‌ای، واترمارک NerdyPrince، و کارهای قابل‌ادامه بعد از بستن پنل یا ری‌استارت مرورگر.

> نسخهٔ ۱.x یک ضبط‌کنندهٔ MSE/popup بود که در بازنویسی ۲.۰.۰ کامل حذف شد. آنچه در ادامه می‌آید تنها رفتار نسخهٔ فعلی است.

**ساختهٔ [Nerdy Prince](https://github.com/Nerdy-Prince)** · **X: [@Nerdy_Prince1](https://x.com/Nerdy_Prince1)** · **مخزن: [nerdyprince-video-grabber](https://github.com/Nerdy-Prince/nerdyprince-video-grabber)**

### 📸 نمایی از پنل

| پنل دانلودها | تنظیمات |
|:--:|:--:|
| ![panel](docs/panel.png) | ![settings](docs/settings.png) |

### نصب (Unpacked)

1. `chrome://extensions` را باز کن.
2. **Developer mode** را روشن کن.
3. **Load unpacked** و پوشهٔ پروژه را انتخاب کن.
4. روی آیکون اکستنشن بزن تا **پنل کناری** باز شود (Chrome 116+).

همهٔ کتابخانه‌ها داخل بسته‌اند: `lib/hls.min.js` (پخش HLS و پیش‌نمایش TS)، `lib/Vazirmatn-Variable.woff2` (فونت رابط، مجوز OFL در `lib/Vazirmatn-OFL.txt`)، `lib/Inter-Variable.ttf` (فونت واترمارک، OFL)، `lib/watermark.js`. هیچ کد راه‌دور و هیچ `eval` استفاده نمی‌شود (قید MV3).

### معماری

| بخش | فایل | نقش |
|---|---|---|
| سرویس‌ورکر | `background.js` | هماهنگی، ذخیرهٔ وضعیت، `chrome.downloads`، قاعده‌های Referer |
| شناسایی | `content/detect.js` | `<video>/<audio>/<source>`، درج دیرهنگام، shadow root باز، iframe، Resource Timing، JSON-LD، متا، پیمایش درخت، سیگنال‌های DRM |
| طبقه‌بندی | `core/classify.mjs` | **تنها منبع حقیقت** پسوندها/Content-Type/نوع؛ سه regex دیگر از همین لیست ساخته می‌شوند |
| موتور | `core/*.mjs` | تجزیهٔ پلی‌لیست و MPD، AES-128، muxer خالص JS، تأیید ساختاری، ماشین وضعیت کار، retry |
| دانلود | `offscreen/worker.mjs` + `offscreen/opfs-store.mjs` | **تنها** جایی که دانلود شبکه انجام می‌شود؛ نوشتن بی‌درنگ در OPFS |
| رابط | `ui/panel.html/.css/.mjs` | پنل کناری: لیست، کیفیت، پیشرفت، پیش‌نمایش، ضبط زنده، Resume |
| پخش‌کننده | `ui/player.mjs/.css` | اتاق نمایش (`.npp-*`): ترابری، تایم‌کد، نوار قطعه، سرعت، PiP، تمام‌صفحه |
| تم | `ui/tokens.css` | توکن‌های رنگ/فاصله/شعاع/حرکت — تم روشن و تاریک |

چرا offscreen: پاپ‌آپ و پنل با بسته‌شدن نابود می‌شوند و سرویس‌ورکر پس از ~۳۰ ثانیه بی‌کاری از حافظه می‌رود. کارهای دانلود در یک offscreen document می‌مانند و پنل هیچ کاری از خودش نگه نمی‌دارد.

### شناسایی

- عناصر `<video>/<audio>/<source>` و درج دیرهنگام (MutationObserver، ۸ پاس تا ۱٫۲ ثانیه)
- iframeها (`all_frames: true`)؛ `frameId` هر آیتم ثبت می‌شود
- shadow rootهای باز، به‌صورت بازگشتی
- `performance.getEntriesByType("resource")`، JSON-LD، `og:`/`twitter:`، و پیمایش محدود درخت DOM
- `chrome.webRequest` فقط برای مشاهده، با فیلتر مشتق‌شده از `MEDIA_EXT_PATTERN`
- **فهرست پسوندها یک‌جا است:** `m3u8`، `mpd` و ۱۸ پسوند مستقیم (`mp4 m4v webm mkv mov ts m4s ogv flv 3gp mp3 m4a aac ogg oga opus wav flac`). `background.js` و `content/detect.js` هیچ regex دست‌نویس جداگانه‌ای ندارند و یک تست drift همین را قفل می‌کند.
- `blob:` هرگز برای دانلود پیشنهاد نمی‌شود؛ منبع واقعی از درخواست‌های مشاهده‌شده استخراج می‌شود
- سیگنال DRM: هوک `requestMediaKeySystemAccess`، `HTMLMediaElement.setMediaKeys`، جست‌وجوی Widevine/PlayReady، `data-drm`/`encrypted`، و اعلام مستقیم content script با `DRM_SIGNAL`

هر آیتم: `id, tabId, frameId, pageUrl, url, kind (direct|hls|dash|unresolved), variants, duration, drm, isLive, audioOnly, sources, status`.

### دانلود

- **فایل مستقیم:** درخواست Range وقتی `Accept-Ranges: bytes`؛ مقایسهٔ بایت‌ها با `Content-Length`/`Content-Range` و درخواست مجدد فقط بازهٔ کم‌آمده (`RANGE_MISMATCH`).
- **HLS:** تجزیهٔ master، انتخاب variant، پلی‌لیست رسانه، `EXT-X-MAP`، `EXT-X-KEY` با ارث‌بری، و گروه‌های `EXT-X-MEDIA:TYPE=AUDIO` که به یک زیرپلن صوتی باز می‌شوند.
- **AES-128:** فقط با `KEYFORMAT` پیش‌فرض (identity). IV از attribute، در غیر این صورت شمارهٔ ترتیب رسانه به‌صورت ۱۲۸ بیتی big-endian؛ رمزگشایی با WebCrypto.
- **DASH:** فقط MPD ایستا و بدون `ContentProtection` (بدون `SegmentTimeline` و `SegmentBase`). `SegmentTemplate`/`SegmentList` پشتیبانی می‌شود و اگر صدا و تصویر در دو AdaptationSet جدا باشند، هر دو دانلود و با muxer داخلی به یک MP4 تبدیل می‌شوند.
- **ادغام:** فقط وقتی هر دو ترک fMP4 باشند. اگر ترک دوم MPEG-TS باشد با دلیل `ts-tracks` کنار گذاشته می‌شود؛ شکست ادغام گزارش می‌شود و ویدیو سالم می‌ماند. هیچ re-encode و هیچ canvas/MediaRecorder در مسیر خروجی نیست.
- **جریان به دیسک:** هر قطعه بی‌درنگ در OPFS نوشته می‌شود؛ فایل کامل در RAM نگه داشته نمی‌شود.
- **تأیید پیش از تحویل:** همهٔ قطعه‌ها با ۲۰۰/۲۰۶، اندازهٔ TS بخش‌پذیر بر ۱۸۸ با `0x47` روی مرزها، پارس شدن MP4 و وجود `moov` (به‌همراه `mdat`/`moof`). تنها پس از تأیید، بلاب از OPFS به `chrome.downloads` تحویل داده و در `complete`/`interrupted` آزاد می‌شود.
- **نام و مقصد فایل:** نام از عنوان عنصر و پسوند واقعی خروجی ساخته می‌شود و پسوند دیگر تکرار نمی‌شود (`sample.mp4`، نه `sample.mp4.mp4`). پوشهٔ انتخابی هم تو در تو می‌ماند (`Videos/NerdyPrince`) و هر بخشش جداگانه پاکسازی می‌شود، پس `..` نمی‌تواند از پوشهٔ دانلود بیرون بزند و سقف ۸۰ نویسهٔ مسیر سر جایش است.
- **کیفیت:** پیش‌فرض بالاترین variant (بالاترین `BANDWIDTH`، سپس `RESOLUTION`)؛ کاربر می‌تواند هر variant را انتخاب کند.
- **همزمانی و تلاش مجدد:** ۱ تا ۸ قطعهٔ موازی (پیش‌فرض ۴) با نوشتن به ترتیب ایندکس؛ مهلت ۲۰ ثانیه برای هر درخواست، حداکثر ۴ تلاش با backoff نمایی + jitter کامل، و احترام به `Retry-After` در 429/503.
- **Referer/Origin:** در صورت نیاز میزبان، قاعدهٔ session در `declarativeNetRequest` محدود به همان کار ساخته و در پایان کار پاک می‌شود.

### ضبط زندهٔ HLS

پلی‌لیست بدون `EXT-X-ENDLIST` دیگر رد نمی‌شود:

- **دانلود ساده** یک «عکس لحظه‌ای» از پنجرهٔ فعلی است و یک فایل کامل و تأییدشده می‌دهد.
- **ضبط زنده** (دکمهٔ «ضبط زنده» روی ردیف‌های زندهٔ HLS) تا پایان استریم ادامه می‌دهد: قطعه‌ها با `EXT-X-MEDIA-SEQUENCE` شناسایی و از تکرار جلوگیری می‌شود، پس پنجرهٔ لغزان نتیجه را خراب نمی‌کند.
- توقف با `stopReason` گزارش می‌شود: `endlist`، `aborted`، `maxDuration`، `maxBytes`، `maxMs` یا `unknown`.
- سقف‌های کاربر در تنظیمات: مدت ضبط ۰ تا ۶۰۰ ثانیه (۰ = بی‌نهایت) و سقف حجم؛ سقف زمانی مطلق ۶ ساعت. یک ضبط زنده هیچ‌وقت Resume نمی‌شود (پنجرهٔ پلی‌لیست جابه‌جا شده و ادامه‌دادن فایل را خراب می‌کند).

### خطاها و ادامه

وضعیت‌ها: `queued → resolving → downloading → verifying → finalizing → done|failed|paused|interrupted|unsupported`. هر گذار در storage نوشته می‌شود؛ گذار غیرمجاز خطا می‌دهد.

۱۴ کد خطا: `HTTP_403`, `HTTP_404`, `HTTP_429`, `HTTP_500`, `TIMEOUT`, `SEGMENT_MISSING`, `KEY_FETCH_FAILED`, `VERIFY_FAILED`, `DRM`, `LIVE`, `UNSUPPORTED_FORMAT`, `RANGE_MISMATCH`, `NETWORK`, `CANCELLED` — هر کدام در پنل به متن فارسی ترجمه و با دکمهٔ Retry نمایش داده می‌شوند.

- ادامه از قطعهٔ خطادیده، نه از صفر؛ قطعهٔ تکمیل‌شده هرگز دوباره گرفته نمی‌شود.
- توقف کاربر کار را `paused` می‌کند و بعداً با Resume ادامه می‌یابد.
- در 403/410 (URL امضاشدهٔ منقضی): شناسایی روی همان تب دوباره اجرا و قطعهٔ خطادیده یک بار دیگر تلاش می‌شود.

### چرخهٔ عمر

- کارها در `chrome.storage.local` و نتایج اسکن هر تب در `chrome.storage.session`.
- سرویس‌ورکر در startup/install/هر بیداری کارها را بازسازی و با `chrome.downloads.search` تطبیق می‌دهد.
- پنل از storage رندر می‌شود و به `storage.onChanged` گوش می‌دهد؛ بازکردن دوباره بدون اسکن مجدد همان لیست را نشان می‌دهد.
- کاری که هنگام خاموش‌شدن اکستنشن در حال اجرا بوده `interrupted` می‌شود و با Resume از پیشرفت ذخیره‌شده و فایل ناقص OPFS ادامه می‌دهد. معیار «چه چیزی قبلاً نوشته شده» خودِ فایل است نه شمارندهٔ پیشرفت: ترتیب نوشتن در دفترِ کنارش ثبت می‌شود، دنبالهٔ نیمه‌تمام پیش از ادامه بریده می‌شود و هیچ قطعه‌ای دو بار نوشته نمی‌شود.
- یک کار تنها وقتی `done` می‌شود که `downloads.onChanged` وضعیت `complete` را تأیید کند.

### رابط کاربری — «Signal Deck»

پنل فارسی و راست‌به‌چپ است؛ اعداد ماشینی (حجم، درصد، تایم‌کد، رزولوشن، بیت‌ریت) لاتین می‌مانند و متن‌ها با ارقام فارسی نوشته می‌شوند. همهٔ رنگ‌ها از `ui/tokens.css` می‌آیند (تیرهٔ گرم به‌عنوان پیش‌فرض، تم روشن کاغذی) و کلاس‌های پنل و پخش‌کننده هیچ هم‌پوشانی ندارند.

- **ردیف هر آیتم:** بج نوع/کیفیت، انتخابگر variant برای HLS، و دکمه‌هایی که با هاور/فوکوس ظاهر می‌شوند (کروم تیک).
- **پیش‌نمایش کوچک (peek):** پنجره هرگز روی نوار دکمه‌های ردیف خودش نمی‌افتد — نه روی دکمهٔ دانلود و نه روی بقیهٔ کنترل‌ها. اول کامل زیر نوار (با ۸ پیکسل فاصله) می‌نشیند و اگر آن‌جا جا نباشد کامل بالای نوار؛ پس مسیر رسیدن به دانلود همیشه باز است و همان لحظه هم تأیید می‌شود که عنصر زیر نشانگر خودِ دکمهٔ دانلود است. با ورود نشانگر به هر کنترل ردیف، پنجره بی‌درنگ بسته می‌شود؛ و اگر نشانگر از ردیف بیرون برود، مهار هندسی پنجره را می‌بندد و پنجره دیگر زیر نشانگرِ رفته برنمی‌گردد. یک کاشی ۱۱۲×۶۳ (نسبت ۱۶:۹) کنار دکمهٔ دانلود که با هاور یا فوکوس، بی‌صدا پخش می‌شود. کاشی روی هیچ متنی نمی‌نویسد: بی‌صدایی با `muted` تضمین می‌شود، نه با برچسب — و هیچ تولتیپ و چیپی هم روی پنجره نمی‌آید، چون پنجره فقط باید تصویر باشد. برای اینکه موسِ در حال عبور از فهرست، دانلود بی‌مورد راه نیندازد، پخش ۲۰۰ میلی‌ثانیه بعد از توقف موس شروع می‌شود و با خروج موس (یا ۱۸۰ میلی‌ثانیه مهلت) پاک می‌شود. پنجرهٔ زنده به یک پنجرهٔ واقعی ۳۲۰×۱۸۰ (سقف ۳۲۰، کف ۲۲۸، همیشه ۱۶:۹) بزرگ می‌شود: اندازه‌اش از عرض جعبهٔ اسکرول حساب می‌شود و جایش با `position: fixed` و مختصات پیکسلی داخل همان جعبه مهار می‌شود، پس هیچ لبه‌اش بریده نمی‌شود و نوار دکمه‌ها هم جابه‌جا نمی‌شود (رشد با FLIP از خود کاشی آغاز می‌شود). برای ردیف‌های صوتی، DRM و DASH ساخته نمی‌شود. اگر ردیف نزدیک لبهٔ پایین دید باشد، پنجره داخل «باند دید» پنل مهار میشود — اشتراک دید با جعبهٔ اسکرول، منهای نوار بالای چسبان و نوار وضعیت — پس پنجره هرگز زیر نوار وضعیت یا بیرون از دید نمیافتد؛ در این حالت ممکن است تا حدود ۱۳۰ پیکسل بالاتر از مرکز ردیف بایستد (اندازه‌گیری روی آخرین ردیف: کف پنجره ۱۰ پیکسل بالاتر از کف باند).
- **پخش بی‌وقف پنجرهٔ peek:** تا پیش از این `play()` فقط یک‌بار و پیش از رسیدن داده‌ها خواسته می‌شد؛ اگر مرورگر آن درخواست را معلق می‌گذاشت، پنجره باز می‌ماند ولی هیچ فریمی حرکت نمی‌کرد. حالا رویدادهای `loadeddata` و `canplay` دوباره `play()` را می‌پرسند. اندازه‌گیری با نشانگر واقعی روی ردیف `sample.mp4`: پنجره در ۱۴۰ و نخستین فریم در ۲۷۲ میلی‌ثانیه.
- **اتاق نمایش:** پیش‌نمایش بزرگ در یک پخش‌کنندهٔ کامل — پردهٔ تاریک، نوار پرفراژ فیلم، ترابری با تایم‌کد مونو، نوار قطعه‌های ضبط‌شده، انتخاب سرعت، PiP، تمام‌صفحه و میان‌برهای کیبورد. Escape فقط وقتی می‌بندد که در تمام‌صفحه نباشی. چیدمان ترابری با container query به عرض پنل واکنش می‌دهد (نه به عرض پنجره) و حباب زمان روی دو سر نوار داخل قاب کلیپ می‌شود. پیش‌نمایش فایل تمام‌شدهٔ محلی (OPFS) بدون worker و روی رشتهٔ اصلی remux می‌شود — بایت‌ها همان‌جا در حافظه‌اند و worker فقط یک منبع اضافه است که می‌تواند دیر راه بیفتد — ولی پلی‌لیست‌های شبکه worker خودشان را نگه می‌دارند.
- **پیشرفت کار:** ریل با درصد، سرعت، ETA و تیک قطعه‌ها؛ دکمه‌های Pause/Resume/Cancel/Open/Reveal/Retry/Remove و پیش‌نمایش فایل تمام‌شده. ضبط زنده طول مشخصی ندارد، پس به‌جای درصد جعلی نوارش به‌صورت نوار متحرک و فقط تا وقتی ضبط در جریان است نشان داده می‌شود (با prefers-reduced-motion ثابت می‌ماند). ردیف ناموفق دلیل را مینویسد (کد و پیام فنی) و «تلاش دوباره» از همان نقطه ادامه میدهد؛ اگر خطا از نوع نشانی منقضیشده باشد، سرویسورکر یکبار خودش نشانی تازه میگیرد — همان یکبار و نه در حلقه — و اگر آن هم شکست بخورد، دلیل نهایی روی ردیف میماند.
- **فهرست دانلودها بدون تلنبار:** کارهای تمام‌شده فهرست را شلوغ نمی‌کنند. همیشه دیده می‌شوند: کارهای در جریان، متوقف‌شده، نیمه‌کاره و ناموفق؛ از کارهای تمام‌شده فقط ۶ تای تازه‌تر می‌مانند و بقیه پشت دکمهٔ «تاریخچه (N)» جمع می‌شوند (با `aria-pressed` و ذخیرهٔ وضعیت). «پاک کردن تمام‌شده‌ها» هم فهرست و هم فایل‌های OPFS آن‌ها را پاک می‌کند.
- **نگه‌داری فایل‌ها:** بایت‌های خام کارهای در جریان/متوقف/نیمه‌کاره و ۶ کار تمام‌شدهٔ آخر نگه داشته می‌شوند؛ فایل کارهای ناموفق، پشتیبانی‌نشده و یتیم پاک می‌شود تا سهم OPFS بی‌دلیل بزرگ نشود. نتیجهٔ جانبی: در اجراهای طولانی، پیش‌نمایش کارهای قدیمی از مسیر شبکه (منیفست + چند قطعه، با سقف ۸ مگابایت) انجام می‌شود و کارهای تازه از دیسک.
- **چیدمان و اسکرول:** فهرست دانلود‌ها گروهٔ مستقل خودش را زیر فهرست تشخیص دارد. وقتی کاری شروع می‌شود، اگر سرِ گروه دانلود‌ها بیرون کادر باشد پنل خودش آن را در دید می‌آورد — بدون انیمیشن، تا با کلیک بعدی رقابت نکند. نوار بالا و نوار وضعیت چسبان می‌مانند و خودِ سند پنل اسکرول می‌شود.
- **حالت‌های خالی و بارگذاری:** اسکلتون‌ها شکل نهایی ردیف را دارند؛ پیام خالی هر گروه جداگانه است.
- امضای **NerdyPrince** در پایین پنل، و «Designed by NerdyPrince» در سرآیند سورس.

### پیش‌نمایش و واترمارک

- MP4/WebM مستقیم از URL خودش پخش می‌شود؛ اگر نشد، از دانلود تمام‌شده.
- دانلودهای تمام‌شده از OPFS با `URL.createObjectURL` **داخل پنل** پخش می‌شوند (فقط URLهای ساختهٔ خود پنل آزاد می‌شوند).
- HLS با hls.js باندل‌شده. خروجی MPEG-TS هم از طریق hls.js با یک پلی‌لیست تک‌قطعهٔ مصنوعی پخش می‌شود: کروم فایل TS را از `blob:` مستقیم پخش نمی‌کند (`MediaError` 4).
- آیتم DRM: دکمهٔ پیش‌نمایش غیرفعال است و دلیل («DRM مانع دانلود است») در همان اتاق نمایش نوشته می‌شود.

روکش پیش‌نمایش: متن **NerdyPrince**، فونت Inter (OFL، باندل‌شده)، پایین-راست، سفید با شفافیت ۷۰٪ و حاشیهٔ تیرهٔ ۱px، حدود ۴٪ ارتفاع ویدیو، `pointer-events: none`.

فایل دانلودشده **re-encode نمی‌شود**. برای حکاکی متن روی خود فایل، اسکریپت محلی:

```bash
python tools/watermark.py "path/to/video.mp4"
```

خروجی `video_NerdyPrince.mp4` است: libx264 با CRF 18 در رزولوشن منبع، صدا copy. اگر ffmpeg روی PATH نباشد، دستور نصب را چاپ و با کد ۲ خارج می‌شود.

### محدودیت‌ها

- **DRM دور زده نمی‌شود.** محتوای EME (Widevine/PlayReady/FairPlay) نه ضبط، نه رمزگشایی و نه دریافت کلید می‌شود؛ سرور لایسنس هرگز صدا زده نمی‌شود. چنین آیتمی `unsupported: DRM` با دلیل گزارش می‌شود — هرگز بی‌صدا شکست نمی‌خورد.
- رمزنگاری پیشرفته‌تر از AES-128 (مثل `SAMPLE-AES` یا `KEYFORMAT` غیر identity) در دستهٔ DRM قرار می‌گیرد.
- DASH فقط ایستا و بدون رمزنگاری، و بدون `SegmentTimeline`/`SegmentBase`.
- ضبط زنده فقط برای HLS؛ یک ضبط نیمه‌کاره قابل ادامه نیست.
- ادغام صدا نیازمند fMP4 در هر دو ترک است؛ ترکیب TS+TS فقط تصویر می‌دهد (با ذکر دلیل).
- سگمنت‌های پراکنده روی صفحه‌های بلند HLS/MSE می‌توانند به‌صورت ردیف‌های جدا دیده شوند (تصمیم آگاهانه: دروغ‌گفتن دربارهٔ منبع بدتر از شلوغی است).

### تست

```bash
npm test              # ۱۱۰ تست واحد: پلی‌لیست، variant، AES-128، بررسی TS/MP4، mux، ماشین وضعیت، طبقه‌بندی، ضبط زنده
npm run test:smoke    # بارگذاری واقعی اکستنشن در کروم و ساخت offscreen
npm run test:acceptance   # ۹۵ بررسی در Chrome for Testing 155
npm run fixtures      # ساخت دوبارهٔ fixtureها
```

`npm run test:e2e` هر دو را پشت سر هم اجرا می‌کند. سرور fixture محلی این‌ها را سرو می‌کند: HLS با TS و fMP4، AES-128 با IV و با شمارهٔ ترتیب، مستقیم با Range، سروری که یک قطعه را یک‌بار می‌اندازد، سروری که یک‌بار 403 می‌دهد، DRM، DASH، DASH با صدای جدا، HLS با صدای جدا، پنجرهٔ لغزان زنده، و صفحه‌هایی با iframe، shadow root و MSE.

### نکتهٔ حقوقی

این ابزار فقط منابع ویدیویی قابل‌دسترسی را شناسایی و دانلود می‌کند. مسئولیت رعایت حق کپی‌رایت و قوانین هر سایت با کاربر است.

---

<div align="center">

Built with NP Developer · by <a href="https://github.com/Nerdy-Prince">Nerdy Prince</a> · <a href="https://x.com/Nerdy_Prince1">𝕏 @Nerdy_Prince1</a>

</div>

---

<!-- np-star -->
## ⭐ Like this project?

If this project was useful to you, please consider leaving a **⭐ star** on GitHub.
It costs you nothing, but it helps the project get discovered by others who need it —
and it's a big motivation for me to keep improving it.

- ⭐ **Star on GitHub:** [https://github.com/Nerdy-Prince/nerdyprince-video-grabber](https://github.com/Nerdy-Prince/nerdyprince-video-grabber)
- 🐦 **Follow on X:** [@Nerdy_Prince1](https://x.com/Nerdy_Prince1)
- 💻 **More of my projects:** [github.com/Nerdy-Prince](https://github.com/Nerdy-Prince)

