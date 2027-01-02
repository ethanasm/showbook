/**
 * Renders the daily email with made-up shows and writes the HTML to disk.
 *
 * Run via:  pnpm email:smoke
 * SMOKE_DAY picks the morning: tonight, news (the default) or near.
 */
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderDailyDigest } from '@showbook/emails';
import { SAMPLE_DAYS, sampleDigest } from '../../emails/src/preview/sample';

const out = process.env.SMOKE_OUT ?? join(tmpdir(), 'showbook-digest.html');
const day = process.env.SMOKE_DAY ?? 'news';

async function main() {
  if (!(day in SAMPLE_DAYS)) throw new Error(`SMOKE_DAY is one of ${Object.keys(SAMPLE_DAYS).join(', ')}`);
  const html = await renderDailyDigest({
    ...sampleDigest(day as keyof typeof SAMPLE_DAYS, process.env.NEXT_PUBLIC_APP_URL ?? 'https://localhost:3001'),
    noRegionNudge: process.env.SMOKE_NO_REGION === '1',
  });
  writeFileSync(out, html);
  console.log(`✓ Rendered daily digest (${html.length} chars)`);
  console.log(`  → ${out}`);
}

main().catch((err) => {
  console.error('✗ Smoke test failed:', err);
  process.exit(1);
});
