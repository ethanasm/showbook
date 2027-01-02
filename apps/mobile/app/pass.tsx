/**
 * The free pass for one show (`components/ShowPass.tsx`). `show` is the one to
 * preview, `check` a saved ticket to look at. Only while Free, Pass and Pro
 * apply, which isn't on the live site.
 */

import React from 'react';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ProLink, ProStep, ProText } from '../components/ProParts';
import { ShowPass } from '../components/ShowPass';
import { useNetwork } from '@/lib/network';
import { useSubscription } from '@/lib/useSubscription';

const one = (value: string | string[] | undefined) => (typeof value === 'string' && value ? value : undefined);

export default function PassScreen(): React.JSX.Element {
  const router = useRouter();
  const { online } = useNetwork();
  const params = useLocalSearchParams();
  // It may have been used on the website since.
  const { status, plan, failed, retry } = useSubscription({ enabled: online, refetchOnMount: 'always' });
  if (plan && plan.tier !== 'pro') {
    return <ShowPass plan={plan} showId={one(params.show)} check={one(params.check)} fromShow={params.from === 'show'} />;
  }
  // Pro covers every show, and without plans there is no pass.
  if (status !== undefined && !failed) return <Redirect href={plan ? '/subscribe' : '/me'} />;
  return (
    <ProStep
      title="Free Pro Show Pass"
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
      testID="pass-loading"
    >
      {online && failed ? (
        <ProLink label="Couldn't load your pass. Try again" onPress={retry} testID="pass-retry" />
      ) : (
        <ProText size="body">{online ? 'Checking…' : 'Available when online'}</ProText>
      )}
    </ProStep>
  );
}
