/**
 * Font loader.
 *
 * Datebook ships a single family, Figtree, in weights 400 to 800. Each
 * `Font.loadAsync` key becomes the family name React Native resolves
 * `fontFamily: '<name>'` against. RN does NOT auto-pick a weighted face
 * for a registered family, so callers spell the weight into the family
 * name (`'Figtree 600'`) and drop `fontWeight`.
 */

import * as Font from 'expo-font';
import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { Figtree_700Bold } from '@expo-google-fonts/figtree/700Bold';
import { Figtree_800ExtraBold } from '@expo-google-fonts/figtree/800ExtraBold';

export async function loadAppFonts(): Promise<void> {
  await Font.loadAsync({
    'Figtree 400': Figtree_400Regular,
    'Figtree 500': Figtree_500Medium,
    'Figtree 600': Figtree_600SemiBold,
    'Figtree 700': Figtree_700Bold,
    'Figtree 800': Figtree_800ExtraBold,
  });
}
