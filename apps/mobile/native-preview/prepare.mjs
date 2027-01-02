/**
 * Adds a page to this checkout that says what iOS has of the app's Live
 * Activity, for the iPhone journey. CI runs it on a checkout it throws away.
 *
 *   node native-preview/prepare.mjs --change-this-checkout
 */
import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.argv.includes('--change-this-checkout')) {
  throw new Error('This adds a page to the app. Run it in a throwaway checkout with --change-this-checkout.');
}
const here = path.dirname(fileURLToPath(import.meta.url));
copyFileSync(path.join(here, 'screen.tsx'), path.join(path.dirname(here), 'app/native-preview.tsx'));
