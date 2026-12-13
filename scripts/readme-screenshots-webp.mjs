#!/usr/bin/env node
// Convert the README gallery PNGs to WebP. Called by
// scripts/readme-screenshots.sh; see docs/specs/VERIFICATION.md.
//
// Usage: node scripts/readme-screenshots-webp.mjs <raw png dir> <out dir>
//
// sharp is not a direct dependency: it comes with Next.js, so it is
// resolved from apps/web rather than added to the workspace.

import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.join(root, 'apps/web/package.json'))('sharp');

const README_SCREENSHOTS = [
  'web-home-dark',
  'web-artist-dark',
  'web-show-media-dark',
  'web-predicted-setlist-light',
  'web-discover-light',
  'web-map-dark',
  'web-stats-light',
  'web-artists-light',
  'web-venues-dark',
  'iphone-home-dark',
  'iphone-show-detail-dark',
  'ipad-shows-light',
];

const [rawDir, outDir] = process.argv.slice(2);
if (!rawDir || !outDir) {
  process.stderr.write('usage: readme-screenshots-webp.mjs <raw png dir> <out dir>\n');
  process.exit(2);
}

mkdirSync(outDir, { recursive: true });
for (const name of README_SCREENSHOTS) {
  // A missing PNG throws here, which fails the run instead of leaving a
  // stale image in docs/screenshots.
  await sharp(path.join(rawDir, `${name}.png`))
    .webp({ quality: 80, effort: 6 })
    .toFile(path.join(outDir, `${name}.webp`));
}
