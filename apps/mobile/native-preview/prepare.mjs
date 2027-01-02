/**
 * Turns this checkout into the preview build: the app plus notifications, a
 * widget and a Live Activity. CI runs it on a checkout it throws away.
 *
 *   node native-preview/prepare.mjs --change-this-checkout
 *
 * The native packages are added here and not in package.json because a change
 * there, or in app.config.ts, sends the next merge to the app stores. They
 * move into the app proper with the first feature that ships them.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.argv.includes('--change-this-checkout')) {
  throw new Error('This edits package.json, app.config.ts and app code. Run it in a throwaway checkout with --change-this-checkout.');
}
const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.dirname(here);

// expo-widgets 58.0.30 is the last that takes the @expo/ui this Expo release has.
const packages = ['expo-notifications@58.1.12', 'expo-widgets@58.0.30', 'expo-application@58.1.2'];
const add = () => spawnSync('pnpm', ['add', '--save-exact', ...packages], { cwd: app, stdio: 'inherit', env: { ...process.env, CI: '' } }).status === 0;
// On the Macs pnpm can fail to open a package it is just linking (EINVAL). Adding again finishes it.
if (!add() && !add()) process.exit(1);

const configPath = path.join(app, 'app.config.ts');
const config = readFileSync(configPath, 'utf8');
const plugins = `  plugins: [
    'expo-notifications',
    ['expo-widgets', { widgets: [{ name: 'NextShow', displayName: 'Next show', description: 'Test', ios: { supportedFamilies: ['systemSmall'] } }] }],
`;
if (config.split('  plugins: [\n').length !== 2) throw new Error('app.config.ts no longer has one plugins list');
writeFileSync(configPath, config.replace('  plugins: [\n', plugins));

copyFileSync(path.join(here, 'push.ts'), path.join(app, 'lib/push/native.ts'));
copyFileSync(path.join(here, 'live-activity.tsx'), path.join(app, 'lib/live-activity/native.tsx'));
rmSync(path.join(app, 'lib/live-activity/native.ts'));
copyFileSync(path.join(here, 'countdown.tsx'), path.join(app, 'lib/native-preview-countdown.tsx'));
copyFileSync(path.join(here, 'screen.tsx'), path.join(app, 'app/native-preview.tsx'));
