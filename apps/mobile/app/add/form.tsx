/**
 * Add show, prefilled: the same one-screen form + chat as the Add tab,
 * presented as a modal and seeded from route params. Search, map,
 * discover, venue / artist pages, the Wallet pass hand-off and the
 * festival-poster flow all route here. Saving routes back to the Add
 * tab with `savedShowId` so it can show the confirmation card.
 */

import React from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';

import { AddShowScreen } from '../../components/add/AddShowScreen';
import { newPerformerRowId } from '../../components/LineupEditor';
import { formValuesFromParams, paramString } from '@/lib/addShow';

// Stable reference: an inline options literal re-fires setOptions on
// every render, which loops on iOS (see web-tests/add-form.spec.ts).
const SCREEN_OPTIONS = { presentation: 'modal', gestureEnabled: true } as const;

export default function AddFormScreen(): React.JSX.Element {
  const params = useLocalSearchParams();
  // Read the params once; later param changes must not wipe user edits.
  const [seed] = React.useState(() => {
    const isWallet = paramString(params.source) === 'wallet';
    return {
      values: formValuesFromParams(params, newPerformerRowId),
      importSource: isWallet ? ('wallet' as const) : null,
      wallet: isWallet
        ? {
            serialNumber: paramString(params.walletSerial),
            passTypeIdentifier: paramString(params.walletPassType),
            date: paramString(params.walletDate),
            startTime: paramString(params.walletTime),
          }
        : null,
    };
  });

  return (
    <>
      <Stack.Screen options={SCREEN_OPTIONS} />
      <AddShowScreen
        variant="modal"
        initialValues={seed.values}
        importSource={seed.importSource}
        wallet={seed.wallet}
      />
    </>
  );
}
