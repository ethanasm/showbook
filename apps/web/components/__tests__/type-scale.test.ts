import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { TYPE_SCALE_PX, fs, stepFor } from "../../lib/type-scale";

// Ratchet for the 2026-12 type scale (12 / 14 / 16 / 20 / 32). New code uses
// the `fs` tokens; this counts the raw pixel font sizes that are left and
// fails if the number goes up. When a change converts more of them, lower
// RAW_FONT_SIZE_BASELINE to the new count so it can't drift back.
const RAW_FONT_SIZE_BASELINE = 792;

const WEB_ROOT = join(__dirname, "..", "..");
const SCAN_DIRS = ["app", "components"];
// `fontSize: 13` / `fontSize: isMobile ? 11 : 13` (the first literal) in
// TS(X), and `font-size: 13px` in CSS.
const RAW_TSX = /fontSize:\s*(?:[\w.]+\s*\?\s*)?[0-9]+(?:\.[0-9]+)?(?![0-9.])/g;
const RAW_CSS = /font-size:\s*[0-9]+(?:\.[0-9]+)?px/g;

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx?|css)$/.test(name)) out.push(path);
  }
  return out;
}

function countRawSizes(): { total: number; byFile: [string, number][] } {
  const byFile: [string, number][] = [];
  let total = 0;
  for (const dir of SCAN_DIRS) {
    for (const file of walk(join(WEB_ROOT, dir), [])) {
      const src = readFileSync(file, "utf8");
      const re = file.endsWith(".css") ? RAW_CSS : RAW_TSX;
      const n = src.match(re)?.length ?? 0;
      if (n > 0) byFile.push([relative(WEB_ROOT, file), n]);
      total += n;
    }
  }
  byFile.sort((a, b) => b[1] - a[1]);
  return { total, byFile };
}

test("raw font sizes do not grow past the baseline", () => {
  const { total, byFile } = countRawSizes();
  assert.ok(
    total <= RAW_FONT_SIZE_BASELINE,
    `${total} raw font sizes (baseline ${RAW_FONT_SIZE_BASELINE}). ` +
      `Use the fs tokens from lib/type-scale.ts instead of a pixel value. ` +
      `Top files: ${byFile.slice(0, 5).map(([f, n]) => `${f} (${n})`).join(", ")}`,
  );
});

test("converted screens stay on the scale", () => {
  const converted = [
    "components/shows-list/ShowsListView.tsx",
    "components/shows-list/FilterBar.tsx",
    "components/shows-list/BulkImportModal.tsx",
  ];
  for (const file of converted) {
    const src = readFileSync(join(WEB_ROOT, file), "utf8");
    assert.deepEqual(src.match(RAW_TSX) ?? [], [], `${file} has raw font sizes`);
  }
});

test("globals.css defines every step at its pixel size", () => {
  const css = readFileSync(join(WEB_ROOT, "app", "globals.css"), "utf8");
  for (const [step, px] of Object.entries(TYPE_SCALE_PX)) {
    assert.match(css, new RegExp(`--fs-${step}:\\s*${px}px;`), `--fs-${step}`);
    assert.equal(fs[step as keyof typeof fs], `var(--fs-${step})`);
  }
});

test("stepFor maps the old sizes onto the nearest role", () => {
  assert.equal(stepFor(11.5), "meta");
  assert.equal(stepFor(12.5), "meta");
  assert.equal(stepFor(13), "body");
  assert.equal(stepFor(13.5), "body");
  assert.equal(stepFor(15), "row");
  assert.equal(stepFor(17), "row");
  assert.equal(stepFor(19), "section");
  assert.equal(stepFor(28), "page");
  assert.equal(stepFor(30), "page");
});
