/**
 * Who says what is on at a venue, when they were last asked, following it, and
 * a page somebody suggests. Website twin: `apps/web/components/alerts/VenueCoverage.tsx`;
 * the words are shared.
 */

import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import {
  COVERAGE_WORDS as W,
  coverageCard,
  directionsUrl,
  isVenuePlaceholder,
  officialPage,
  placeOf,
} from '@showbook/shared';

import { Button } from '../design-system';
import { Sheet } from '../Sheet';
import { SheetField } from '../SheetField';
import { CardLines, ShowRowLink } from '../show-page/cards';
import { AlertCard, AlertError, AlertHeading, AlertLink, AlertNote, AlertSmall } from './AlertParts';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { ArrowUpRight, Check, Info, Link, MapPin, Plus } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc, type RouterOutput } from '@/lib/trpc';

type Client = ReturnType<typeof trpc.useUtils>['client'];
export type Coverage = RouterOutput<Client['venues']['coverage']['query']>;

interface CoveredVenue {
  id: string;
  name: string;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  googlePlaceId: string | null;
  isFollowed: boolean;
}

const roomLine = (venue: CoveredVenue, room: string): string =>
  [room, isVenuePlaceholder(venue.city) ? null : venue.city].filter(Boolean).join(' · ');

export function VenueCoverageCard({
  venue,
  coverage,
  pending,
  onToggleFollow,
  onMakeActive,
}: {
  venue: CoveredVenue;
  coverage: NonNullable<Coverage>;
  pending: boolean;
  onToggleFollow: () => void;
  onMakeActive: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const [managing, setManaging] = React.useState(false);
  const card = coverageCard(coverage);
  const { officialUrl, room, counts } = coverage;
  return (
    <AlertCard testID="venue-coverage">
      <Text style={[styles.kicker, { color: colors.muted }]}>{card.kicker.toUpperCase()}</Text>
      <Text style={[styles.line, { color: colors.muted }]}>{card.line}</Text>
      {room && room !== venue.name ? <CardLines lines={[[W.room, roomLine(venue, room)]]} /> : null}
      <Button
        label={!venue.isFollowed ? W.follow : counts ? W.following : W.setAside}
        variant={venue.isFollowed ? 'secondary' : 'primary'}
        size="lg"
        fullWidth
        disabled={pending}
        leftIcon={
          venue.isFollowed ? (
            <Check size={20} color={colors.ink} strokeWidth={2.4} />
          ) : (
            <Plus size={20} color={colors.accentText} strokeWidth={2.4} />
          )
        }
        onPress={venue.isFollowed ? () => setManaging(true) : onToggleFollow}
        testID="coverage-follow"
      />
      {card.places ? <AlertNote Icon={Info} title={card.places} text={W.placesText} /> : null}
      {officialUrl ? (
        <AlertLink
          Icon={ArrowUpRight}
          label={W.listings}
          role="link"
          onPress={() => {
            Linking.openURL(officialUrl).catch(() => showToast({ kind: 'error', text: "Couldn't open the official page" }));
          }}
          testID="coverage-official"
        />
      ) : null}
      <Sheet
        open={managing}
        onClose={() => setManaging(false)}
        fit
        estimatedContentHeight={250}
        bodyStyle={styles.sheet}
        bodyTestID="coverage-manage"
      >
        <AlertHeading>{counts ? W.manageTitle : W.setAsideTitle}</AlertHeading>
        <AlertSmall>{counts ? W.manageText : W.setAsideText}</AlertSmall>
        <Button
          label={counts ? W.keep : W.makeActive}
          size="lg"
          fullWidth
          onPress={() => {
            setManaging(false);
            if (!counts) onMakeActive();
          }}
          testID="coverage-keep"
        />
        <Button
          label={W.unfollow}
          variant="secondary"
          size="lg"
          fullWidth
          onPress={() => {
            setManaging(false);
            onToggleFollow();
          }}
          testID="coverage-unfollow"
        />
      </Sheet>
    </AlertCard>
  );
}

/** Suggesting a listing, and the way there. */
export function VenueCoverageRows({
  venue,
  coverage,
  onSuggested,
}: {
  venue: CoveredVenue;
  coverage: NonNullable<Coverage>;
  onSuggested: () => unknown;
}): React.JSX.Element {
  const { showToast } = useFeedback();
  const [suggesting, setSuggesting] = React.useState(false);
  const { suggestion } = coverage;
  const place = placeOf(venue, coverage.place);
  return (
    <View>
      <ShowRowLink
        icon={Link}
        title={suggestion ? W.suggested : W.suggest}
        sub={suggestion ? suggestion.replace(/^https:\/\/([^/]+).*$/, '$1') : W.suggestText}
        onPress={() => setSuggesting(true)}
        testID="suggest-listing"
      />
      <ShowRowLink
        icon={MapPin}
        title="Directions"
        sub={roomLine(venue, place.name)}
        ruled
        onPress={() => {
          Linking.openURL(directionsUrl(place)).catch(() => showToast({ kind: 'error', text: "Couldn't open maps." }));
        }}
        testID="venue-directions"
      />
      <Sheet
        open={suggesting}
        onClose={() => setSuggesting(false)}
        fit
        estimatedContentHeight={360}
        bodyStyle={styles.sheet}
        bodyTestID="suggest-form"
        bodyKeyboardShouldPersistTaps="handled"
      >
        {suggesting ? (
          <SuggestForm venue={venue} suggestion={suggestion} onSuggested={onSuggested} onClose={() => setSuggesting(false)} />
        ) : null}
      </Sheet>
    </View>
  );
}

function SuggestForm({
  venue,
  suggestion,
  onSuggested,
  onClose,
}: {
  venue: CoveredVenue;
  suggestion: string | null;
  onSuggested: () => unknown;
  onClose: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const [url, setUrl] = React.useState(suggestion ?? '');
  const [invalid, setInvalid] = React.useState(false);
  const save = trpc.venues.suggestListing.useMutation({
    onSuccess: async () => {
      await onSuggested();
      showToast({ kind: 'success', text: W.suggestSaved });
      onClose();
    },
  });
  const submit = (): void => {
    const page = officialPage(url);
    setInvalid(!page);
    if (page && !save.isPending) save.mutate({ venueId: venue.id, url: page });
  };
  return (
    <>
      <AlertHeading>{W.suggestTitle}</AlertHeading>
      <Text style={[styles.line, { color: colors.muted }]}>{venue.name}</Text>
      <SheetField
        label={W.suggestPage}
        value={url}
        onChangeText={(text) => {
          setUrl(text);
          setInvalid(false);
        }}
        placeholder="https://…"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={2000}
        returnKeyType="done"
        onSubmitEditing={submit}
        error={invalid ? W.suggestInvalid : null}
        testID="suggest-url"
      />
      <AlertSmall>{W.suggestNote}</AlertSmall>
      {save.error ? <AlertError>{toUserMessage(save.error, W.suggestFailed)}</AlertError> : null}
      <Button label={W.suggestSave} size="lg" fullWidth loading={save.isPending} onPress={submit} testID="suggest-save" />
      <Button label="Cancel" variant="secondary" size="lg" fullWidth onPress={onClose} />
    </>
  );
}

const styles = StyleSheet.create({
  kicker: { fontFamily: 'Figtree 700', fontSize: 12, lineHeight: 17, letterSpacing: 1.4 },
  line: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 22 },
  sheet: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 14 },
});
