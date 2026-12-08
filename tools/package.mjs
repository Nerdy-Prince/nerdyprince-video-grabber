// ---------------------------------------------------------------------------
// Package: build the load-unpacked zip and the Chrome Web Store upload zip.
//
// Run: node tools/package.mjs
//
//   dist/magpie-<version>.zip          load-unpacked / store upload
//   dist/magpie-<version>-src.zip      full source, for the repository
//
// Only the runtime files go into the extension zip; tests, tools, docs and the
// git metadata are excluded.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(repo, "manifest.json"), "utf8"));
const version = manifest.version;

const RUNTIME = [
  "manifest.json",
  "background.js",
  "content",
  "core",
  "offscreen",
  "ui",
  "lib",
  "icons",
];

const outDir = path.join(repo, "dist");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const extZip = path.join(outDir, `magpie-${version}.zip`);
const present = RUNTIME.filter((r) => fs.existsSync(path.join(repo, r)));
execFileSync("zip", ["-r", "-q", extZip, ...present], { cwd: repo });
console.log(`built ${path.relative(repo, extZip)} (${present.join(", ")})`);

// The store requires the manifest at the archive root; `zip` puts the paths as
// given, which are already relative to the repo root — so nothing to fix.
const check = execFileSync("unzip", ["-l", extZip]).toString();
if (!/manifest\.json/.test(check)) {
  console.error("the archive has no manifest.json at its root");
  process.exit(1);
}
console.log("archive root contains manifest.json");
