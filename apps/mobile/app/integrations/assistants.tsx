/** AI assistants: the apps (MCP clients) allowed into this Showbook. */

import React from 'react';
import { useRouter } from 'expo-router';
import { ConnectedAppsSection } from '../../components/ConnectedAppsSection';
import { SettingsScreen } from '../../components/settings/SettingsList';

export default function AssistantsScreen(): React.JSX.Element {
  const router = useRouter();
  return (
    <SettingsScreen
      title="AI assistants"
      subtitle="Apps you've let read and add to your Showbook"
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
    >
      <ConnectedAppsSection />
    </SettingsScreen>
  );
}
