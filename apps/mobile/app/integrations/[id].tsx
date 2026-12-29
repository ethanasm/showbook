/**
 * Integration manage screen — pushed from the Me integration rows.
 * Datebook layout (plan Task 4.7, built from `C-Mobile-Gmail` and
 * `C-Mobile-Spotify`).
 *
 * Spotify, Apple Music and Gmail have their own static routes, so they never land here.
 * The remaining rows are built-in data sources:
 *
 *   - Ticketmaster + Google Places are app-wide API keys baked into the
 *     Showbook backend (`TICKETMASTER_API_KEY` / `GOOGLE_PLACES_API_KEY`),
 *     and Wikidata is a keyless public API. They power show enrichment,
 *     the city / venue search and theatre-cast enrichment on every
 *     signed-in account without a per-user connect step, so the screen
 *     explains the always-on status.
 *   - An unknown id falls back to a "manage from web" note.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check, Library, MapPin, Plug, Ticket } from '@/lib/icons';
import { EmptyState } from '../../components/EmptyState';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsTag,
} from '../../components/settings/SettingsList';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';

type IntegrationId =
  | 'gmail'
  | 'ticketmaster'
  | 'google-places'
  | 'spotify'
  | 'apple-music'
  | 'wikidata';

interface IntegrationCopy {
  title: string;
  subtitle?: string;
  /** "Built-in" rows: app-wide API key, always-on. */
  builtIn?: {
    icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
    blurb: string;
    /** Comma-separated list of what this data source powers. */
    powers: readonly string[];
  };
}

const INTEGRATIONS: Record<IntegrationId, IntegrationCopy> = {
  gmail: { title: 'Gmail' },
  ticketmaster: {
    title: 'Ticketmaster',
    subtitle: 'Venues, performers and announcements',
    builtIn: {
      icon: Ticket,
      blurb:
        'Showbook talks to the Ticketmaster Discovery API through a shared, app-wide key — no per-account sign-in needed.',
      powers: [
        'Venue details + seat / pricing on imported shows',
        'Performer images + tour information',
        'Resale-marketplace announcements in your regions',
      ],
    },
  },
  'google-places': {
    title: 'Google Places',
    subtitle: 'City search, venues and maps',
    builtIn: {
      icon: MapPin,
      blurb:
        'Showbook uses Google Places under a shared, app-wide key. Search results and coordinates come back to your device without you connecting an account.',
      powers: [
        'City search when adding a region',
        'Venue lookup + follow-from-search',
        'Map photos + addresses for venue cards',
      ],
    },
  },
  wikidata: {
    title: 'Wikidata',
    subtitle: 'Theatre cast and headshots',
    builtIn: {
      icon: Library,
      blurb:
        'Showbook queries the public Wikidata API (no key, no sign-in) to enrich theatre cast members — the people who mostly have no Ticketmaster page.',
      powers: [
        'Cast typeahead suggestions when adding a theatre show',
        'Cast headshots from Wikimedia Commons',
        'MusicBrainz links that unify stage-and-screen performers',
      ],
    },
  },
  spotify: { title: 'Spotify' },
  'apple-music': { title: 'Apple Music' },
};

export default function IntegrationDetail(): React.JSX.Element {
  const router = useRouter();
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { id } = useLocalSearchParams<{ id: string }>();
  const integration: IntegrationCopy | null =
    id && id in INTEGRATIONS ? INTEGRATIONS[id as IntegrationId] : null;
  const title = integration?.title ?? 'Integration';
  const builtIn = integration?.builtIn;

  return (
    <SettingsScreen
      title={title}
      subtitle={integration?.subtitle}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
    >
      {builtIn ? (
        <>
          <SettingsSection style={styles.first}>
            <SettingsRow
              icon={builtIn.icon}
              label={title}
              detail="Built-in, shared by every account"
              accessory={<SettingsTag label="Connected" />}
            />
            <View style={styles.blurbWrap}>
              <Text style={[styles.blurb, { color: colors.muted }]}>{builtIn.blurb}</Text>
            </View>
          </SettingsSection>

          <SettingsSection title="What it powers">
            {builtIn.powers.map((power) => (
              <View key={power} style={styles.powerRow}>
                <Check size={18} color={colors.positive} strokeWidth={2.4} />
                <Text style={[styles.powerText, { color: colors.ink }]}>{power}</Text>
              </View>
            ))}
          </SettingsSection>

          <Text style={[styles.footer, { color: colors.muted }]}>
            No per-user sign-in. This data source is shared across every Showbook account.
          </Text>
        </>
      ) : (
        <View style={styles.empty}>
          <EmptyState
            icon={<Plug size={40} color={colors.muted} />}
            title="Not yet on mobile"
            subtitle={`Connecting ${title} from mobile isn't wired up yet. For now, manage this integration from the web app.`}
          />
        </View>
      )}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  first: { marginTop: 8 },
  blurbWrap: { paddingHorizontal: 16, paddingVertical: 14 },
  blurb: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
  },
  powerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  powerText: {
    flex: 1,
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
  },
  footer: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    textAlign: 'center',
    paddingTop: 16,
    paddingHorizontal: 12,
  },
  empty: { minHeight: 360 },
});
