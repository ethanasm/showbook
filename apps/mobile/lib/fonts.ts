/**
 * Font loader.
 *
 * Datebook ships a single family, Figtree, in weights 400 to 800. Each
 * `Font.loadAsync` key becomes the family name React Native resolves
 * `fontFamily: '<name>'` against. RN does NOT auto-pick a weighted face
 * for a registered family, so callers spell the weight into the family
 * name (`'Geist Sans 600'`) and drop `fontWeight`.
 *
 * The legacy family names are kept as aliases so no call site changes:
 * `'Geist Sans'` / `'Geist Sans 400'..'700'` and `'Geist Mono'` /
 * `'Geist Mono 400'..'700'` map to the matching Figtree weight, and
 * `'Fraunces'` maps to Figtree 800. `'Figtree 800'` is the new name for the
 * heavy display weight. Renaming the call sites is a later task.
 */

import * as Font from 'expo-font';
import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { Figtree_700Bold } from '@expo-google-fonts/figtree/700Bold';
import { Figtree_800ExtraBold } from '@expo-google-fonts/figtree/800ExtraBold';

export async function loadAppFonts(): Promise<void> {
  await Font.loadAsync({
    'Figtree 800': Figtree_800ExtraBold,
    Fraunces: Figtree_800ExtraBold,
    'Geist Sans': Figtree_400Regular,
    'Geist Sans 400': Figtree_400Regular,
    'Geist Sans 500': Figtree_500Medium,
    'Geist Sans 600': Figtree_600SemiBold,
    'Geist Sans 700': Figtree_700Bold,
    'Geist Mono': Figtree_400Regular,
    'Geist Mono 400': Figtree_400Regular,
    'Geist Mono 500': Figtree_500Medium,
    'Geist Mono 600': Figtree_600SemiBold,
    'Geist Mono 700': Figtree_700Bold,
  });
}
