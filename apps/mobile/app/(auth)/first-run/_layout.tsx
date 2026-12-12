/**
 * Stack layout for the first-run permission sequence.
 * No header, no swipe-back — these screens are gated by the auth flow and
 * users should advance via the explicit Continue / Skip buttons.
 */

import { Stack } from 'expo-router';
import { useLeaveWizardIfOnboarded } from '@/lib/useOnboardingRecord';

export default function FirstRunLayout() {
  useLeaveWizardIfOnboarded();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        gestureEnabled: false,
        animation: 'slide_from_right',
      }}
    />
  );
}
