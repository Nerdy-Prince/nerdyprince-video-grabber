// ---------------------------------------------------------------------------
// Lint: the cross-file invariants that a single-file check cannot see.
//
// Run: node tools/lint.mjs
//
//   * every JS/MJS source parses
//   * the canonical extension list is identical in core/classify.mjs and
//     content/detect.js (the drift that once let a URL one file knew be
//     invisible to another)
//   * manifest.json names only files that exist
//   * no remote code and no `eval` (an MV3 hard requirement)
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
let failed = 0;
const fail = (msg) => {
  failed += 1;
  console.error(`x ${msg}`);
};
const ok = (msg) => console.log(`ok ${msg}`);

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === "node_modules" || name === ".git" || name === "fixtures") continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (/\.(mjs|js)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

// 1. Syntax ------------------------------------------------------------------
const sources = walk(repo).filter(
  (f) => !f.includes(`${path.sep}lib${path.sep}`) && !f.endsWith(`${path.sep}lint.mjs`)
);
for (const file of sources) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (e) {
    fail(`${path.relative(repo, file)} does not parse: ${String(e.stderr || e).split("\n")[0]}`);
  }
}
if (!failed) ok("every JS/MJS source parses");

// 2. Extension-list drift ----------------------------------------------------
const classify = fs.readFileSync(path.join(repo, "core/classify.mjs"), "utf8");
const detect = fs.readFileSync(path.join(repo, "content/detect.js"), "utf8");
const listOf = (src, name) => {
  const m = new RegExp(`${name}\\s*=\\s*(?:Object\\.freeze\\()?\\[([^\\]]*)\\]`).exec(src);
  return m ? m[1].replace(/["'\s]/g, "").split(",").filter(Boolean).sort() : null;
};
const canonicalDirect = listOf(classify, "DIRECT_EXTENSIONS");
const localDirect = listOf(detect, "LOCAL_DIRECT_EXT");
if (!canonicalDirect || !localDirect) fail("could not read the extension lists");
else if (canonicalDirect.join(",") !== localDirect.join(",")) {
  fail(`extension lists drifted:\n  core/classify: ${canonicalDirect.join(" ")}\n  content/detect: ${localDirect.join(" ")}`);
} else {
  ok(`the extension list matches across core and content (${canonicalDirect.length} direct)`);
}

// 3. Manifest file existence -------------------------------------------------
const manifest = JSON.parse(fs.readFileSync(path.join(repo, "manifest.json"), "utf8"));
const refs = [
  manifest.background && manifest.background.service_worker,
  manifest.side_panel && manifest.side_panel.default_path,
  ...Object.values(manifest.icons || {}),
  ...(manifest.content_scripts || []).flatMap((c) => c.js || []),
  ...(manifest.web_accessible_resources || []).flatMap((w) => w.resources || []),
].filter(Boolean);
const missing = refs.filter((r) => !fs.existsSync(path.join(repo, r)));
if (missing.length) fail(`manifest names missing files: ${missing.join(", ")}`);
else ok(`manifest references ${refs.length} files, all present`);

// 4. No remote code / eval ---------------------------------------------------
const offenders = [];
for (const file of sources) {
  const src = fs.readFileSync(file, "utf8");
  if (/\beval\s*\(/.test(src)) offenders.push(`${path.relative(repo, file)} uses eval()`);
  if (/new\s+Function\s*\(/.test(src)) offenders.push(`${path.relative(repo, file)} uses the Function constructor`);
}
if (offenders.length) fail(`eval or Function constructor found:\n  ${offenders.join("\n  ")}`);
else ok("no eval and no Function constructor (MV3 clean)");

if (failed) {
  console.error(`\n${failed} lint problem(s).`);
  process.exit(1);
}
console.log("\nAll lint checks passed.");
