#!/usr/bin/env python3
"""
NerdyPrince watermark (burn-in).

The browser extension is forbidden from re-encoding media, so the saved file is
always the original bytes. That is why the preview watermark is an overlay and
this script exists next to it: it burns the SAME text, the SAME font and the
SAME geometry into a copy of the file, locally, with ffmpeg.

Usage
-----
    python tools/watermark.py <input> [<input> ...]
    python tools/watermark.py -o outdir <input>
    python tools/watermark.py --force <input>

For each input `movie.mp4` it writes `movie_NerdyPrince.mp4`:

    * libx264, CRF 18 (visually lossless for the purpose), source resolution
    * audio stream copied, not re-encoded, when the container allows it
    * video is re-encoded because burning text in requires it; nothing else
      about the picture is touched (no scaling, no cropping, no deinterlacing)

Geometry is measured against the video's height, matching lib/watermark.js:

    font size   = 4%  of height
    corner inset= 2.2% of height, from the bottom-right
    colour      = white at 70% opacity with a 1px dark outline

If ffmpeg is not on PATH the script prints install instructions and exits 2.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

# --- geometry: keep in step with lib/watermark.js ---------------------------

TEXT = "NerdyPrince"
HEIGHT_RATIO = 0.04  # font size as a fraction of video height
INSET_RATIO = 0.022  # corner inset as a fraction of video height
FILL = "white@0.7"
OUTLINE = "black@0.55"
OUTLINE_WIDTH = 1

CRF = 18
PRESET = "medium"

SUFFIX = "_NerdyPrince"

FONT_RELATIVE = Path("lib") / "Inter-Variable.ttf"

INSTALL_HELP = """\
ffmpeg was not found on PATH.

Install it, then run this script again:

  Windows   winget install Gyan.FFmpeg
            (or: choco install ffmpeg)
            Restart your terminal so PATH is refreshed.

  macOS     brew install ffmpeg

  Debian    sudo apt update && sudo apt install ffmpeg
  Fedora    sudo dnf install ffmpeg
  Arch      sudo pacman -S ffmpeg

Verify with:  ffmpeg -version
"""


def die(message: str, code: int = 1) -> "None":
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(code)


def find_ffmpeg() -> str:
    exe = shutil.which("ffmpeg")
    if not exe:
        print(INSTALL_HELP, file=sys.stderr)
        raise SystemExit(2)
    return exe


def has_drawtext(ffmpeg: str) -> bool:
    """drawtext needs ffmpeg built with libfreetype; many 'lite' builds lack it."""
    try:
        out = subprocess.run(
            [ffmpeg, "-hide_banner", "-filters"],
            capture_output=True,
            text=True,
            timeout=30,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return " drawtext " in out


def font_path() -> Path:
    here = Path(__file__).resolve().parent
    candidate = here.parent / FONT_RELATIVE
    if candidate.is_file():
        return candidate

    # Fall back to a system UI font rather than failing: the point of the
    # bundled font is identical rendering everywhere, so we warn loudly.
    for system in (
        Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts" / "segoeui.ttf",
        Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    ):
        if system.is_file():
            print(
                f"warning: bundled font not found at {candidate}; using {system} instead. "
                "The burn-in will not match the preview exactly.",
                file=sys.stderr,
            )
            return system

    die(f"no usable font: {candidate} is missing and no system fallback was found")


def probe_has_audio(ffmpeg: str, path: Path) -> bool:
    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        try:
            res = subprocess.run(
                [
                    ffprobe,
                    "-v",
                    "error",
                    "-select_streams",
                    "a",
                    "-show_entries",
                    "stream=index",
                    "-of",
                    "csv=p=0",
                    str(path),
                ],
                capture_output=True,
                text=True,
                timeout=60,
            )
            return bool(res.stdout.strip())
        except (OSError, subprocess.SubprocessError):
            pass

    # No ffprobe: let ffmpeg tell us by mapping optimistically and letting the
    # retry path (which drops the audio map) handle the no-audio case.
    return True


def build_filter(font: Path) -> str:
    """
    The drawtext expression. `h` is the video height in pixels, so the geometry
    scales with the source exactly as the preview overlay does.
    """
    font_escaped = str(font).replace("\\", "/").replace(":", r"\:")
    # Text goes through a literal here rather than textfile= so the command is
    # self-contained; only ":" and "'" need escaping inside a filter literal.
    literal = TEXT.replace(":", r"\:").replace("'", r"\'")

    return (
        f"drawtext=fontfile='{font_escaped}'"
        f":text='{literal}'"
        f":fontsize=h*{HEIGHT_RATIO}"
        f":fontcolor={FILL}"
        f":borderw={OUTLINE_WIDTH}"
        f":bordercolor={OUTLINE}"
        f":x=w-text_w-h*{INSET_RATIO}"
        f":y=h-text_h-h*{INSET_RATIO}"
    )


def run_ffmpeg(ffmpeg: str, args: list, label: str) -> bool:
    """Run one ffmpeg invocation, echoing its output only when it fails."""
    print(f"  {label}")
    res = subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", *args], capture_output=True, text=True)
    if res.returncode != 0:
        err = (res.stderr or "").strip()
        if err:
            print("\n".join(f"    {line}" for line in err.splitlines()[-12:]), file=sys.stderr)
        return False
    return True


def watermark_one(ffmpeg: str, src: Path, out_dir: Path, force: bool) -> bool:
    if not src.is_file():
        print(f"skip: {src} is not a file", file=sys.stderr)
        return False

    out = out_dir / f"{src.stem}{SUFFIX}.mp4"
    if out.exists() and not force:
        print(f"skip: {out} already exists (use --force to overwrite)", file=sys.stderr)
        return False

    font = font_path()
    filt = build_filter(font)

    common = [
        "-map",
        "0:v:0",
        "-vf",
        filt,
        "-c:v",
        "libx264",
        "-crf",
        str(CRF),
        "-preset",
        PRESET,
        "-pix_fmt",
        "yuv420p",
        # Source resolution is preserved: no -s, no scale filter.
        "-movflags",
        "+faststart",
    ]

    # ASCII only: a Windows console defaults to cp1252 and a Unicode arrow in
    # a print() raises rather than degrading.
    print(f"-> {src.name}")

    # Preferred path: copy the audio stream untouched.
    args_copy = ["-i", str(src), *common]
    has_audio = probe_has_audio(ffmpeg, src)
    if has_audio:
        args_copy += ["-map", "0:a?", "-c:a", "copy"]

    args_copy += [str(out)]

    if run_ffmpeg(ffmpeg, args_copy, "libx264 crf 18, audio copied"):
        print(f"  wrote {out}")
        return True

    if has_audio:
        # A copy can fail when the audio codec is not allowed in MP4 (or the
        # stream is corrupt). Transcoding the audio is the only way to finish,
        # and we say so rather than silently changing the output.
        print("  audio stream copy failed; retrying with an AAC transcode", file=sys.stderr)
        args_aac = ["-i", str(src), *common, "-map", "0:a?", "-c:a", "aac", "-b:a", "192k", str(out)]
        if run_ffmpeg(ffmpeg, args_aac, "libx264 crf 18, audio re-encoded to AAC"):
            print(f"  wrote {out}")
            return True

    print(f"failed: could not watermark {src}", file=sys.stderr)
    return False


def main(argv: "list[str] | None" = None) -> int:
    # A Windows console defaults to a legacy code page; a non-ASCII character in
    # any message would otherwise abort the run. Degrade instead of raising.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass

    parser = argparse.ArgumentParser(
        prog="watermark.py",
        description=f"Burn the {TEXT} watermark into a video, using ffmpeg.",
    )
    parser.add_argument("inputs", nargs="+", help="input video file(s)")
    parser.add_argument("-o", "--outdir", default=None, help="write the results here (default: beside each input)")
    parser.add_argument("-f", "--force", action="store_true", help="overwrite an existing output file")
    args = parser.parse_args(argv)

    ffmpeg = find_ffmpeg()
    if not has_drawtext(ffmpeg):
        die(
            f"{ffmpeg} has no 'drawtext' filter, so this build cannot burn in text "
            "(it was compiled without libfreetype). Install a full build:\n\n" + INSTALL_HELP,
            2,
        )

    outdir = Path(args.outdir).expanduser().resolve() if args.outdir else None
    if outdir:
        outdir.mkdir(parents=True, exist_ok=True)

    ok = 0
    for raw in args.inputs:
        src = Path(raw).expanduser().resolve()
        target = outdir if outdir else src.parent
        if watermark_one(ffmpeg, src, target, args.force):
            ok += 1

    total = len(args.inputs)
    print(f"\n{ok}/{total} file(s) watermarked")
    return 0 if ok == total and ok > 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
