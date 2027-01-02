/**
 * Admin-only bottom sheet to edit a venue's CANONICAL location — the
 * shared `venues.city` / `stateRegion` / `country` every user sees.
 * Mirrors the web app's inline `AdminVenueLocation` editor on the venue
 * detail page and routes through the same `admin.updateVenueLocation`
 * mutation.
 *
 * Unlike the per-user `venues.rename` alias, location is a shared field
 * with no per-user override, so this is gated to admins. The mutation is
 * online-only (not routed through the offline outbox) — matching
 * `RenameVenueSheet`'s admin-rename action and `AdminSection`.
 *
 * The primary motivation is fixing Gmail-imported venues whose city came
 * in as the literal "Unknown": nothing else can edit it, and the
 * coordinate / Ticketmaster backfills both skip `city = 'Unknown'` rows.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Sheet } from './Sheet';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { InputMaxLength } from '@showbook/shared';

export interface EditVenueLocationSheetProps {
  open: boolean;
  onClose: () => void;
  venueId: string;
  city: string;
  stateRegion?: string | null;
  country: string;
  outdoorSource?: string | null;
}


// First-frame guess for Sheet `fit` (it measures after): padding 4 + 16,
// title 24, hint 23, four fields of 69 (label + gap + 48 input), actions
// 50, and 12pt gaps between the seven blocks.
const ESTIMATED_BODY_HEIGHT = 4 + 24 + 23 + 4 * 69 + 50 + 6 * 12 + 16;

export function EditVenueLocationSheet({
  open,
  onClose,
  venueId,
  city,
  stateRegion,
  country,
  outdoorSource,
}: EditVenueLocationSheetProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();

  const [cityDraft, setCityDraft] = React.useState(city);
  const [regionDraft, setRegionDraft] = React.useState(stateRegion ?? '');
  const [countryDraft, setCountryDraft] = React.useState(country);
  const [outdoorDraft, setOutdoorDraft] = React.useState(outdoorSource ?? '');
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setCityDraft(city);
      setRegionDraft(stateRegion ?? '');
      setCountryDraft(country);
      setOutdoorDraft(outdoorSource ?? '');
      setSubmitting(false);
    }
  }, [open, city, stateRegion, country, outdoorSource]);

  const trimmedCity = cityDraft.trim();
  const trimmedCountry = countryDraft.trim();
  const canSubmit =
    trimmedCity.length > 0 && trimmedCountry.length > 0 && !submitting;

  const updateLocation = trpc.admin.updateVenueLocation.useMutation();

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await updateLocation.mutateAsync({
        venueId,
        city: trimmedCity,
        stateRegion: regionDraft.trim() || null,
        country: trimmedCountry,
        outdoorSource: outdoorDraft.trim() || null,
      });
      void utils.venues.detail.invalidate({ venueId });
      void utils.venues.followed.invalidate();
      void utils.venues.list.invalidate();
      showToast({ kind: 'success', text: 'Venue location updated' });
      onClose();
    } catch (err) {
      showToast({
        kind: 'error',
        text: toUserMessage(err, 'Could not update venue location'),
      });
      setSubmitting(false);
    }
  };

  const fieldInputStyle = [
    styles.input,
    {
      color: colors.ink,
      backgroundColor: colors.surfaceRaised,
    },
  ];

  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      estimatedContentHeight={ESTIMATED_BODY_HEIGHT}
      bodyStyle={styles.body}
      bodyTestID="edit-location-sheet-body"
      bodyKeyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.title, { color: colors.ink }]}>Edit location</Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        Admin · everyone sees this. Fixes a venue with no real city.
      </Text>

      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.muted }]}>CITY</Text>
        <TextInput
          value={cityDraft}
          onChangeText={setCityDraft}
          autoFocus
          maxLength={InputMaxLength.venueCity}
          placeholder="City"
          placeholderTextColor={colors.faint}
          testID="edit-location-city"
          style={fieldInputStyle}
        />
      </View>

      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.muted }]}>
          STATE / REGION
        </Text>
        <TextInput
          value={regionDraft}
          onChangeText={setRegionDraft}
          maxLength={InputMaxLength.venueRegion}
          placeholder="State or region (optional)"
          placeholderTextColor={colors.faint}
          testID="edit-location-region"
          style={fieldInputStyle}
        />
      </View>

      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.muted }]}>COUNTRY</Text>
        <TextInput
          value={countryDraft}
          onChangeText={setCountryDraft}
          maxLength={InputMaxLength.venueCountry}
          placeholder="Country"
          placeholderTextColor={colors.faint}
          testID="edit-location-country"
          style={fieldInputStyle}
        />
      </View>

      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.muted }]}>OUTDOORS, SAYS THIS PAGE</Text>
        <TextInput
          value={outdoorDraft}
          onChangeText={setOutdoorDraft}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={500}
          placeholder="https://, or empty for indoors"
          placeholderTextColor={colors.faint}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
          testID="edit-location-outdoor"
          style={fieldInputStyle}
        />
      </View>

      <View style={styles.actionsRow}>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          style={({ pressed }) => [
            styles.cancelBtn,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Text style={[styles.cancelLabel, { color: colors.ink }]}>Cancel</Text>
        </Pressable>
        <Pressable
          onPress={() => void submit()}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel="Save venue location"
          testID="edit-location-save"
          style={({ pressed }) => [
            styles.confirmBtn,
            {
              backgroundColor: colors.accent,
              opacity: !canSubmit ? 0.5 : pressed ? 0.85 : 1,
            },
          ]}
        >
          <Text style={[styles.confirmLabel, { color: colors.accentText }]}>
            {submitting ? 'Saving…' : 'Save'}
          </Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
    gap: 12,
  },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: 20 * -0.02,
  },
  hint: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 19,
    marginBottom: 4,
  },
  field: {
    gap: 6,
  },
  label: {
    fontFamily: 'Figtree 600',
    fontSize: 12,
    letterSpacing: 0.6,
  },
  // Datebook inputs are filled, not outlined.
  input: {
    fontFamily: 'Figtree 500',
    fontSize: 16,
    minHeight: 48,
    borderRadius: RADII.sm,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 6,
  },
  cancelBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
  },
  cancelLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  confirmBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
  },
  confirmLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
});
