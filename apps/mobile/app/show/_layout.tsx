/**
 * Stack layout for the /show/* group.
 *
 * The root layout uses <Slot/>, so this Stack is the only navigation
 * container above the detail screen. We hide the native header because
 * the screen renders its own TopBar (with a back leading slot) that
 * matches the design tokens; the platform header would be redundant
 * and use the wrong typography.
 *
 * Add media and Tag performers are plain pushes. They were native form
 * sheets for a while, but a form sheet's frame doesn't match the root
 * safe-area insets these screens pad by, and Add media opens the system
 * photo picker on mount, which iOS can refuse while a sheet is still
 * presenting. Edit show sets `modal` itself (a page sheet on iPad).
 */

import React from 'react';
import { Stack } from 'expo-router';

import { sideSafeAreaScreenLayout } from '../../components/SideSafeAreaLayout';

export default function ShowStackLayout(): React.JSX.Element {
  return <Stack screenOptions={{ headerShown: false }} screenLayout={sideSafeAreaScreenLayout} />;
}
