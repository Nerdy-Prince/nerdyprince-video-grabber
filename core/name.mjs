// ---------------------------------------------------------------------------
// The name a finished download is saved under.
//
// This lives in the pure core because it is a rule worth testing on its own:
// the offscreen document cannot be imported in Node (it wants `chrome.*` at the
// top level), and the one bug this rule exists to prevent — a file arriving as
// `clip.mp4.mp4` — is invisible until the user opens their downloads folder.
// ---------------------------------------------------------------------------

/** Strip what a filesystem will not take, collapse whitespace, cap the length. */
export function sanitizeFilename(name, fallback = "video") {
  const clean = String(name || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return clean || fallback;
}

/**
 * The title, plus the extension the bytes actually are.
 *
 * A direct file names itself: the item title for `clip.mp4` is `clip.mp4`, so
 * appending the format blindly saved `clip.mp4.mp4`. Only a trailing extension
 * *equal* to the one being written is dropped — `master.m3u8` + `ts` still
 * becomes `master.m3u8.ts`, because a playlist is not a `.ts` file however its
 * segments are packaged.
 */
export function makeFilename(title, ext) {
  const suffix = String(ext || "").replace(/^\.+/, "");
  const clean = sanitizeFilename(title, "");
  const tail = new RegExp(`\\.${suffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  const trimmed = suffix && tail.test(clean) ? clean.slice(0, clean.length - suffix.length - 1) : clean;
  const base = trimmed || "video";
  return suffix ? `${base}.${suffix}` : base;
}

/** How long a download folder path may be, separators included. */
export const SUBFOLDER_MAX = 80;

/**
 * The folder a finished download lands in.
 *
 * The value is typed by the user and becomes a path inside `chrome.downloads`,
 * so every segment is rewritten rather than trusted: control characters go,
 * characters a filesystem refuses become `_`, and a leading dot run is stripped
 * — which is what keeps `../../etc` from climbing out of the downloads
 * directory. The slashes themselves survive as separators, so a user who asks
 * for `Videos/NerdyPrince` gets that nested folder instead of the single
 * directory `Videos_NerdyPrince`, and the joined path keeps its length cap.
 */
export function sanitizeSubfolder(value) {
  const parts = String(value || "")
    .split(/[\\/]+/)
    .map((part) =>
      part
        .replace(/[\u0000-\u001f]/g, "")
        .replace(/[*?"<>|:]/g, "_")
        .replace(/^\.+/, "")
        .trim()
    )
    .filter((part) => part.length > 0);
  let path = "";
  for (const part of parts) {
    const next = path ? `${path}/${part}` : part.slice(0, SUBFOLDER_MAX);
    if (next.length > SUBFOLDER_MAX) break;
    path = next;
  }
  return path;
}
