/**
 * Raises a banner while the shared demo account is open, with the way out.
 * Dismissing it lasts until the next launch. Web twin:
 * `apps/web/components/DemoBanner.tsx`. Renders nothing.
 */

import React from 'react';
import { useRouter } from 'expo-router';
import { isDemoUserId } from '@showbook/shared';
import { signOutAndRedirect, useAuth } from '@/lib/auth';
import { useFeedback } from '@/lib/feedback';

export function DemoBanner(): null {
  const { user, signOut } = useAuth();
  const { showBanner, dismissBanner } = useFeedback();
  const router = useRouter();
  const inDemo = isDemoUserId(user?.id);

  React.useEffect(() => {
    if (!inDemo) return;
    const id = showBanner({
      kind: 'info',
      text: "You're in the demo. Changes aren't saved.",
      action: { label: 'Sign in', onPress: () => void signOutAndRedirect(signOut, router) },
    });
    return () => dismissBanner(id);
  }, [inDemo, showBanner, dismissBanner, signOut, router]);

  return null;
}
