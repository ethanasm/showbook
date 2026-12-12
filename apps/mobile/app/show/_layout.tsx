/**
 * Stack layout for the /show/* group.
 *
 * The root layout uses <Slot/>, so this Stack is the only navigation
 * container above the detail screen. We hide the native header because
 * the screen renders its own TopBar (with a back leading slot) that
 * matches the design tokens; the platform header would be redundant
 * and use the wrong typography.
 *
 * Add media and Tag performers are short, self-contained editors, so they
 * present as native form sheets (a centred card on iPad, a sheet on
 * iPhone). The setting is static: switching `presentation` by width class
 * remounts the route. Edit show sets `modal` itself (a page sheet on
 * iPad). The setlist composer stays a push, because a sheet's swipe to
 * dismiss would fight its long-press drag reorder.
 */

import React from 'react';
import { Stack } from 'expo-router';

import { sideSafeAreaScreenLayout } from '../../components/SideSafeAreaLayout';

const EDITOR_SHEET = { presentation: 'formSheet', gestureEnabled: true } as const;

export default function ShowStackLayout(): React.JSX.Element {
  return (
    <Stack screenOptions={{ headerShown: false }} screenLayout={sideSafeAreaScreenLayout}>
      <Stack.Screen name="[id]/upload" options={EDITOR_SHEET} />
      <Stack.Screen name="[id]/tag/[mediaId]" options={EDITOR_SHEET} />
    </Stack>
  );
}
