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

**NerdyPrince Video Grabber** detects and downloads videos on any page — direct files, **HLS** (with **AES-128** decryption) and **static DASH** (with audio muxing) — plus **live HLS recording**, all inside a Persian side-panel UI (the “Signal Deck” theme).

- **Detection** — `<video>`/`<audio>`/`<source>`, late insertion, open shadow roots, iframes, Resource Timing, JSON-LD, meta tags and DRM signals.
- **Verified downloads** — every segment is checked (HTTP 200/206, TS sync bytes, MP4 `moov`) before it is handed to `chrome.downloads`; nothing is left to guesswork.
- **Stream to disk** — segments are written straight to OPFS, so a whole file never sits in RAM, and **Resume** continues from the exact failed segment.
- **Live HLS recording** — playlists without `EXT-X-ENDLIST` can be snapshot-downloaded or recorded to the end, with media-sequence de-duplication and user caps.
- **Honest limits** — DRM (Widevine/PlayReady/FairPlay) is never bypassed; such items are reported with a reason instead of failing silently.

**Install (unpacked):** download the latest **Release**, unzip, open `chrome://extensions`, enable *Developer mode*, click **Load unpacked**, then click the toolbar icon to open the **side panel** (Chrome 116+).

**Tests:** `npm test` (110 unit tests) · `npm run test:e2e` (real-Chromium smoke + acceptance).

**Links:** [Repository](https://github.com/Nerdy-Prince/nerdyprince-video-grabber) · [Issues](https://github.com/Nerdy-Prince/nerdyprince-video-grabber/issues) · [Nerdy Prince on GitHub](https://github.com/Nerdy-Prince) · [@Nerdy_Prince1 on X](https://x.com/Nerdy_Prince1)

---

## فارسی

**ساختهٔ [Nerdy Prince](https://github.com/Nerdy-Prince)** · **X: [@Nerdy_Prince1](https://x.com/Nerdy_Prince1)** · **مخزن: [nerdyprince-video-grabber](https://github.com/Nerdy-Prince/nerdyprince-video-grabber)**

> اسکن هر صفحه برای فایل‌ها و استریم‌های ویدیویی، دانلود واقعی و تأییدشده (مستقیم، HLS با AES-128، DASH ایستا با ادغام صدا)، **ضبط جریان زندهٔ HLS**، پنل کناری فارسی با تم «Signal Deck»، پیش‌نمایش کوچک بی‌صدا روی هاور، اتاق نمایش حرفه‌ای، واترمارک NerdyPrince، و کارهای قابل‌ادامه بعد از بستن پنل یا ری‌استارت مرورگر.

> نسخهٔ ۱.x یک ضبط‌کنندهٔ MSE/popup بود که در بازنویسی ۲.۰.۰ کامل حذف شد. آنچه در ادامه می‌آید تنها رفتار نسخهٔ فعلی است.

## 📸 نمایی از پنل

| پنل دانلودها | تنظیمات |
|:--:|:--:|
| ![panel](docs/panel.png) | ![settings](docs/settings.png) |

---

## نصب (Unpacked)

1. `chrome://extensions` را باز کن.
2. **Developer mode** را روشن کن.
3. **Load unpacked** و پوشهٔ پروژه را انتخاب کن.
4. روی آیکون اکستنشن بزن تا **پنل کناری** باز شود (Chrome 116+).

همهٔ کتابخانه‌ها داخل بسته‌اند: `lib/hls.min.js` (پخش HLS و پیش‌نمایش TS)، `lib/Vazirmatn-Variable.woff2` (فونت رابط، مجوز OFL در `lib/Vazirmatn-OFL.txt`)، `lib/Inter-Variable.ttf` (فونت واترمارک، OFL)، `lib/watermark.js`. هیچ کد راه‌دور و هیچ `eval` استفاده نمی‌شود (قید MV3).

## معماری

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

## شناسایی

- عناصر `<video>/<audio>/<source>` و درج دیرهنگام (MutationObserver، ۸ پاس تا ۱٫۲ ثانیه)
- iframeها (`all_frames: true`)؛ `frameId` هر آیتم ثبت می‌شود
- shadow rootهای باز، به‌صورت بازگشتی
- `performance.getEntriesByType("resource")`، JSON-LD، `og:`/`twitter:`، و پیمایش محدود درخت DOM
- `chrome.webRequest` فقط برای مشاهده، با فیلتر مشتق‌شده از `MEDIA_EXT_PATTERN`
- **فهرست پسوندها یک‌جا است:** `m3u8`، `mpd` و ۱۸ پسوند مستقیم (`mp4 m4v webm mkv mov ts m4s ogv flv 3gp mp3 m4a aac ogg oga opus wav flac`). `background.js` و `content/detect.js` هیچ regex دست‌نویس جداگانه‌ای ندارند و یک تست drift همین را قفل می‌کند.
- `blob:` هرگز برای دانلود پیشنهاد نمی‌شود؛ منبع واقعی از درخواست‌های مشاهده‌شده استخراج می‌شود
- سیگنال DRM: هوک `requestMediaKeySystemAccess`، `HTMLMediaElement.setMediaKeys`، جست‌وجوی Widevine/PlayReady، `data-drm`/`encrypted`، و اعلام مستقیم content script با `DRM_SIGNAL`

هر آیتم: `id, tabId, frameId, pageUrl, url, kind (direct|hls|dash|unresolved), variants, duration, drm, isLive, audioOnly, sources, status`.

## دانلود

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

## ضبط زندهٔ HLS

پلی‌لیست بدون `EXT-X-ENDLIST` دیگر رد نمی‌شود:

- **دانلود ساده** یک «عکس لحظه‌ای» از پنجرهٔ فعلی است و یک فایل کامل و تأییدشده می‌دهد.
- **ضبط زنده** (دکمهٔ «ضبط زنده» روی ردیف‌های زندهٔ HLS) تا پایان استریم ادامه می‌دهد: قطعه‌ها با `EXT-X-MEDIA-SEQUENCE` شناسایی و از تکرار جلوگیری می‌شود، پس پنجرهٔ لغزان نتیجه را خراب نمی‌کند.
- توقف با `stopReason` گزارش می‌شود: `endlist`، `aborted`، `maxDuration`، `maxBytes`، `maxMs` یا `unknown`.
- سقف‌های کاربر در تنظیمات: مدت ضبط ۰ تا ۶۰۰ ثانیه (۰ = بی‌نهایت) و سقف حجم؛ سقف زمانی مطلق ۶ ساعت. یک ضبط زنده هیچ‌وقت Resume نمی‌شود (پنجرهٔ پلی‌لیست جابه‌جا شده و ادامه‌دادن فایل را خراب می‌کند).

## خطاها و ادامه

وضعیت‌ها: `queued → resolving → downloading → verifying → finalizing → done|failed|paused|interrupted|unsupported`. هر گذار در storage نوشته می‌شود؛ گذار غیرمجاز خطا می‌دهد.

۱۴ کد خطا: `HTTP_403`, `HTTP_404`, `HTTP_429`, `HTTP_500`, `TIMEOUT`, `SEGMENT_MISSING`, `KEY_FETCH_FAILED`, `VERIFY_FAILED`, `DRM`, `LIVE`, `UNSUPPORTED_FORMAT`, `RANGE_MISMATCH`, `NETWORK`, `CANCELLED` — هر کدام در پنل به متن فارسی ترجمه و با دکمهٔ Retry نمایش داده می‌شوند.

- ادامه از قطعهٔ خطادیده، نه از صفر؛ قطعهٔ تکمیل‌شده هرگز دوباره گرفته نمی‌شود.
- توقف کاربر کار را `paused` می‌کند و بعداً با Resume ادامه می‌یابد.
- در 403/410 (URL امضاشدهٔ منقضی): شناسایی روی همان تب دوباره اجرا و قطعهٔ خطادیده یک بار دیگر تلاش می‌شود.

## چرخهٔ عمر

- کارها در `chrome.storage.local` و نتایج اسکن هر تب در `chrome.storage.session`.
- سرویس‌ورکر در startup/install/هر بیداری کارها را بازسازی و با `chrome.downloads.search` تطبیق می‌دهد.
- پنل از storage رندر می‌شود و به `storage.onChanged` گوش می‌دهد؛ بازکردن دوباره بدون اسکن مجدد همان لیست را نشان می‌دهد.
- کاری که هنگام خاموش‌شدن اکستنشن در حال اجرا بوده `interrupted` می‌شود و با Resume از پیشرفت ذخیره‌شده و فایل ناقص OPFS ادامه می‌دهد. معیار «چه چیزی قبلاً نوشته شده» خودِ فایل است نه شمارندهٔ پیشرفت: ترتیب نوشتن در دفترِ کنارش ثبت می‌شود، دنبالهٔ نیمه‌تمام پیش از ادامه بریده می‌شود و هیچ قطعه‌ای دو بار نوشته نمی‌شود.
- یک کار تنها وقتی `done` می‌شود که `downloads.onChanged` وضعیت `complete` را تأیید کند.

## رابط کاربری — «Signal Deck»

پنل فارسی و راست‌به‌چپ است؛ اعداد ماشینی (حجم، درصد، تایم‌کد، رزولوشن، بیت‌ریت) لاتین می‌مانند و متن‌ها با ارقام فارسی نوشته می‌شوند. همهٔ رنگ‌ها از `ui/tokens.css` می‌آیند (تیرهٔ گرم به‌عنوان پیش‌فرض، تم روشن کاغذی) و کلاس‌های پنل و پخش‌کننده هیچ هم‌پوشانی ندارند.

- **ردیف هر آیتم:** بج نوع/کیفیت، انتخابگر variant برای HLS، و دکمه‌هایی که با هاور/فوکوس ظاهر می‌شوند (کروم تیک).
- **پیش‌نمایش کوچک (peek):** پنجره هرگز روی نوار دکمه‌های ردیف خودش نمی‌افتد — نه روی دکمهٔ دانلود و نه روی بقیهٔ کنترل‌ها. اول کامل زیر نوار (با ۸ پیکسل فاصله) می‌نشیند و اگر آن‌جا جا نباشد کامل بالای نوار؛ پس مسیر رسیدن به دانلود همیشه باز است و همان لحظه هم تأیید می‌شود که عنصر زیر نشانگر خودِ دکمهٔ دانلود است. با ورود نشانگر به هر کنترل ردیف، پنجره بی‌درنگ بسته می‌شود؛ و اگر نشانگر از ردیف بیرون برود، مهار هندسی پنجره را می‌بندد و پنجره دیگر زیر نشانگرِ رفته برنمی‌گردد. یک کاشی ۱۱۲×۶۳ (نسبت ۱۶:۹) کنار دکمهٔ دانلود که با هاور یا فوکوس، بی‌صدا پخش می‌شود. کاشی روی هیچ متنی نمی‌نویسد: بی‌صدایی با `muted` تضمین می‌شود، نه با برچسب — و هیچ تولتیپ و چیپی هم روی پنجره نمی‌آید، چون پنجره فقط باید تصویر باشد. برای اینکه موسِ در حال عبور از فهرست، دانلود بی‌مورد راه نیندازد، پخش ۲۰۰ میلی‌ثانیه بعد از توقف موس شروع می‌شود و با خروج موس (یا ۱۸۰ میلی‌ثانیه مهلت) پاک می‌شود. پنجرهٔ زنده به یک پنجرهٔ واقعی ۳۲۰×۱۸۰ (سقف ۳۲۰، کف ۲۲۸، همیشه ۱۶:۹) بزرگ می‌شود: اندازه‌اش از عرض جعبهٔ اسکرول حساب می‌شود و جایش با `position: fixed` و مختصات پیکسلی داخل همان جعبه مهار می‌شود، پس هیچ لبه‌اش بریده نمی‌شود و نوار دکمه‌ها هم جابه‌جا نمی‌شود (رشد با FLIP از خود کاشی آغاز می‌شود). برای ردیف‌های صوتی، DRM و DASH ساخته نمی‌شود. اگر ردیف نزدیک لبهٔ پایین دید باشد، پنجره داخل «باند دید» پنل مهار میشود — اشتراک دید با جعبهٔ اسکرول، منهای نوار بالای چسبان و نوار وضعیت — پس پنجره هرگز زیر نوار وضعیت یا بیرون از دید نمیافتد؛ در این حالت ممکن است تا حدود ۱۳۰ پیکسل بالاتر از مرکز ردیف بایستد (اندازهگیری روی آخرین ردیف: کف پنجره ۱۰ پیکسل بالاتر از کف باند).
- **پخش بی‌وقف پنجرهٔ peek:** تا پیش از این `play()` فقط یک‌بار و پیش از رسیدن داده‌ها خواسته می‌شد؛ اگر مرورگر آن درخواست را معلق می‌گذاشت، پنجره باز می‌ماند ولی هیچ فریمی حرکت نمی‌کرد. حالا رویدادهای `loadeddata` و `canplay` دوباره `play()` را می‌پرسند. اندازه‌گیری با نشانگر واقعی روی ردیف `sample.mp4`: پنجره در ۱۴۰ و نخستین فریم در ۲۷۲ میلی‌ثانیه.
- **اتاق نمایش:** پیش‌نمایش بزرگ در یک پخش‌کنندهٔ کامل — پردهٔ تاریک، نوار پرفراژ فیلم، ترابری با تایم‌کد مونو، نوار قطعه‌های ضبط‌شده، انتخاب سرعت، PiP، تمام‌صفحه و میان‌برهای کیبورد. Escape فقط وقتی می‌بندد که در تمام‌صفحه نباشی. چیدمان ترابری با container query به عرض پنل واکنش می‌دهد (نه به عرض پنجره) و حباب زمان روی دو سر نوار داخل قاب کلیپ می‌شود. پیش‌نمایش فایل تمام‌شدهٔ محلی (OPFS) بدون worker و روی رشتهٔ اصلی remux می‌شود — بایت‌ها همان‌جا در حافظه‌اند و worker فقط یک منبع اضافه است که می‌تواند دیر راه بیفتد — ولی پلی‌لیست‌های شبکه worker خودشان را نگه می‌دارند.
- **پیشرفت کار:** ریل با درصد، سرعت، ETA و تیک قطعه‌ها؛ دکمه‌های Pause/Resume/Cancel/Open/Reveal/Retry/Remove و پیش‌نمایش فایل تمام‌شده. ضبط زنده طول مشخصی ندارد، پس به‌جای درصد جعلی نوارش به‌صورت نوار متحرک و فقط تا وقتی ضبط در جریان است نشان داده می‌شود (با prefers-reduced-motion ثابت می‌ماند). ردیف ناموفق دلیل را مینویسد (کد و پیام فنی) و «تلاش دوباره» از همان نقطه ادامه میدهد؛ اگر خطا از نوع نشانی منقضیشده باشد، سرویسورکر یکبار خودش نشانی تازه میگیرد — همان یکبار و نه در حلقه — و اگر آن هم شکست بخورد، دلیل نهایی روی ردیف میماند.
- **فهرست دانلودها بدون تلنبار:** کارهای تمام‌شده فهرست را شلوغ نمی‌کنند. همیشه دیده می‌شوند: کارهای در جریان، متوقف‌شده، نیمه‌کاره و ناموفق؛ از کارهای تمام‌شده فقط ۶ تای تازه‌تر می‌مانند و بقیه پشت دکمهٔ «تاریخچه (N)» جمع می‌شوند (با `aria-pressed` و ذخیرهٔ وضعیت). «پاک کردن تمام‌شده‌ها» هم فهرست و هم فایل‌های OPFS آن‌ها را پاک می‌کند.
- **نگه‌داری فایل‌ها:** بایت‌های خام کارهای در جریان/متوقف/نیمه‌کاره و ۶ کار تمام‌شدهٔ آخر نگه داشته می‌شوند؛ فایل کارهای ناموفق، پشتیبانی‌نشده و یتیم پاک می‌شود تا سهم OPFS بی‌دلیل بزرگ نشود. نتیجهٔ جانبی: در اجراهای طولانی، پیش‌نمایش کارهای قدیمی از مسیر شبکه (منیفست + چند قطعه، با سقف ۸ مگابایت) انجام می‌شود و کارهای تازه از دیسک.
- **چیدمان و اسکرول:** فهرست دانلود‌ها گروهٔ مستقل خودش را زیر فهرست تشخیص دارد. وقتی کاری شروع می‌شود، اگر سرِ گروه دانلود‌ها بیرون کادر باشد پنل خودش آن را در دید می‌آورد — بدون انیمیشن، تا با کلیک بعدی رقابت نکند. نوار بالا و نوار وضعیت چسبان می‌مانند و خودِ سند پنل اسکرول می‌شود.
- **حالت‌های خالی و بارگذاری:** اسکلتون‌ها شکل نهایی ردیف را دارند؛ پیام خالی هر گروه جداگانه است.
- امضای **NerdyPrince** در پایین پنل، و «Designed by NerdyPrince» در سرآیند سورس.

## پیش‌نمایش و واترمارک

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

## محدودیت‌ها

- **DRM دور زده نمی‌شود.** محتوای EME (Widevine/PlayReady/FairPlay) نه ضبط، نه رمزگشایی و نه دریافت کلید می‌شود؛ سرور لایسنس هرگز صدا زده نمی‌شود. چنین آیتمی `unsupported: DRM` با دلیل گزارش می‌شود — هرگز بی‌صدا شکست نمی‌خورد.
- رمزنگاری پیشرفته‌تر از AES-128 (مثل `SAMPLE-AES` یا `KEYFORMAT` غیر identity) در دستهٔ DRM قرار می‌گیرد.
- DASH فقط ایستا و بدون رمزنگاری، و بدون `SegmentTimeline`/`SegmentBase`.
- ضبط زنده فقط برای HLS؛ یک ضبط نیمه‌کاره قابل ادامه نیست.
- ادغام صدا نیازمند fMP4 در هر دو ترک است؛ ترکیب TS+TS فقط تصویر می‌دهد (با ذکر دلیل).
- سگمنت‌های پراکنده روی صفحه‌های بلند HLS/MSE می‌توانند به‌صورت ردیف‌های جدا دیده شوند (تصمیم آگاهانه: دروغ‌گفتن دربارهٔ منبع بدتر از شلوغی است).

## تست

```bash
npm test              # ۱۱۰ تست واحد: پلی‌لیست، variant، AES-128، بررسی TS/MP4، mux، ماشین وضعیت، طبقه‌بندی، ضبط زنده
npm run test:smoke    # بارگذاری واقعی اکستنشن در کروم و ساخت offscreen
npm run test:acceptance   # ۹۵ بررسی در Chrome for Testing 155
npm run fixtures      # ساخت دوبارهٔ fixtureها
```

`npm run test:e2e` هر دو را پشت سر هم اجرا می‌کند. سرور fixture محلی این‌ها را سرو می‌کند: HLS با TS و fMP4، AES-128 با IV و با شمارهٔ ترتیب، مستقیم با Range، سروری که یک قطعه را یک‌بار می‌اندازد، سروری که یک‌بار 403 می‌دهد، DRM، DASH، DASH با صدای جدا، HLS با صدای جدا، پنجرهٔ لغزان زنده، و صفحه‌هایی با iframe، shadow root و MSE.

## نکتهٔ حقوقی

این ابزار فقط منابع ویدیویی قابل‌دسترسی را شناسایی و دانلود می‌کند. مسئولیت رعایت حق کپی‌رایت و قوانین هر سایت با کاربر است.

---

Built with NP Developer · by [Nerdy Prince](https://github.com/Nerdy-Prince) · [𝕏 @Nerdy_Prince1](https://x.com/Nerdy_Prince1)
