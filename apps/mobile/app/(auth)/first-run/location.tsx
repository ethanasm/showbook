/**
 * First-run step 2 — coarse foreground location.
 *
 * We only ever ask for foreground permission — Showbook doesn't need
 * background tracking. On grant we read the device location once
 * (low accuracy is enough — we just need a city) and hand the coords
 * to the region step so the user can confirm or override.
 *
 * When the region step has been dropped from the flow (the user already
 * has a region), the captured coords have nowhere to go, so we fall
 * through to the flow's next screen (gmail) or finish onboarding.
 */

import React from 'react';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { roundRegionCoordinate } from '@showbook/shared';
import { FirstRunStep, MapIllustration, StepCard } from './_components';
import { firstRunStepLabel } from '@/lib/system-states';
import { useFirstRunFlow } from '@/lib/useFirstRunFlow';
import { FIRST_RUN_ROUTES } from '@/lib/first-run-flow';

export default function FirstRunLocation(): React.JSX.Element {
  const router = useRouter();
  const { position, goNext } = useFirstRunFlow();
  const pos = position('location');
  const [pending, setPending] = React.useState(false);

  const advance = React.useCallback(
    (params?: { lat: string; lng: string }) => {
      // Only the region step consumes the device coords. If it's still in
      // the flow, push it directly with the coords; otherwise hand off to
      // the flow's next screen (or finish).
      if (params && pos.nextRoute === FIRST_RUN_ROUTES.region) {
        router.push({ pathname: '/(auth)/first-run/region', params });
      } else {
        goNext('location');
      }
    },
    [goNext, pos.nextRoute, router],
  );

  const onPrimary = React.useCallback(async () => {
    if (pending) return;
    setPending(true);
    let lat: string | undefined;
    let lng: string | undefined;
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.granted) {
        try {
          const pos = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Low,
          });
          // Rounded at once: the exact position goes nowhere else in the app.
          lat = String(roundRegionCoordinate(pos.coords.latitude));
          lng = String(roundRegionCoordinate(pos.coords.longitude));
        } catch {
          // getCurrentPositionAsync can time out on a cold GPS — the region
          // screen handles "no coords" by going straight into the city
          // picker.
        }
      }
    } catch {
      // permission API can throw on some sims — fall through to region step
    } finally {
      setPending(false);
      advance(lat && lng ? { lat, lng } : undefined);
    }
  }, [advance, pending]);

  const illustration = (
    <StepCard padded={false}>
      <MapIllustration height={200} />
    </StepCard>
  );

  return (
    <FirstRunStep
      step={pos.step}
      total={pos.total}
      eyebrow={firstRunStepLabel(pos.step, pos.total)}
      title="Shows near you."
      body="We use your location only to surface venues nearby, focus your daily email on shows around you, and prioritize on-sales in your region. Coarse location is enough — no background tracking."
      illustration={illustration}
      primaryLabel="Share my region"
      onPrimary={onPrimary}
      secondaryLabel="Use city instead"
      onSecondary={() => advance()}
      onSkip={() => advance()}
      pending={pending}
    />
  );
}
