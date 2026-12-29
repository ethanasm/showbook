/**
 * Debounced venue search input.
 *
 * Used in both Add and Edit forms. Holds the raw text in local state,
 * debounces it via `useDebouncedValue`, fires a single `onSearch` call
 * for the most recent stable input, and renders the suggestion list
 * the parent supplies. Empty queries render nothing — selection
 * always happens via tap, never by submit.
 *
 * The component is intentionally headless about API access: the
 * caller passes `onSearch(query)` and an array of `suggestions` so
 * tests can drive it without tRPC or React Query.
 */

import React from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { MapPin, Search } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { FLOAT_SHADOW, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useDebouncedValue } from '@showbook/shared/hooks';

export interface VenueSuggestion {
  /**
   * Stable list key. For local DB venues this is the venue UUID; for
   * Google Places suggestions it's a synthetic `place:${placeId}` token
   * so the row keys don't collide.
   */
  id: string;
  name: string;
  city?: string | null;
  stateRegion?: string | null;
  country?: string | null;
  /**
   * Set when the suggestion comes from Google Places autocomplete and
   * the venue hasn't been materialized into our DB yet. The selection
   * handler in the parent screen calls `venues.createFromPlace` to turn
   * it into a real venue row before setting it on the form.
   */
  placeId?: string;
  /**
   * Free-text address line shown under the suggestion name when present
   * — Google Places returns this; local DB venues fall back to
   * `city, stateRegion`.
   */
  formattedAddress?: string;
}

export interface VenueTypeaheadProps {
  value: string;
  onChange: (text: string) => void;
  onSelect: (venue: VenueSuggestion) => void;
  /**
   * Fired with the debounced (settled) query string. Caller is
   * responsible for actually executing the search and pushing the
   * results back via `suggestions`.
   */
  onSearch: (debouncedQuery: string) => void;
  suggestions: VenueSuggestion[];
  loading?: boolean;
  placeholder?: string;
  debounceMs?: number;
  /** Rendered at the end of the field, e.g. a clear button once a venue is picked. */
  trailing?: React.ReactNode;
  /** Accent outline, for a field the Add chat just filled. */
  highlighted?: boolean;
  /**
   * Shown in the results area while there is text in the box, above any
   * suggestions and also when there are none: the daily-limit notice
   * when Google Places search is paused.
   */
  notice?: React.ReactNode;
  /** Fired when the box is emptied, so the caller can end its search session. */
  onClear?: () => void;
  testID?: string;
}

const DEFAULT_DEBOUNCE = 250;

export function VenueTypeahead({
  value,
  onChange,
  onSelect,
  onSearch,
  suggestions,
  loading = false,
  placeholder = 'Search venues',
  debounceMs = DEFAULT_DEBOUNCE,
  trailing,
  highlighted = false,
  notice,
  onClear,
  testID,
}: VenueTypeaheadProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const debounced = useDebouncedValue(value, debounceMs);
  // After the user taps a suggestion we hide the dropdown until they
  // type again. Without this the parent's `value` update (to the
  // selected venue name) keeps `value.trim().length > 0` true, so the
  // list would stay visible — and the debounced effect below would
  // re-fire `onSearch` against the new value and immediately
  // repopulate it.
  const [dismissed, setDismissed] = React.useState(false);
  // Edit form pre-fills `value` with the existing venue name. Without
  // a focus gate the dropdown would open on mount before the user
  // touched the field. Suggestions only render once the user has
  // actually focused the input.
  const [focused, setFocused] = React.useState(false);
  // Delay the blur so a tap on a suggestion row still fires its
  // `onPress` before the dropdown unmounts.
  const blurTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (blurTimerRef.current !== null) clearTimeout(blurTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    if (dismissed) return;
    if (!focused) return;
    const trimmed = debounced.trim();
    if (trimmed.length === 0) return;
    onSearch(trimmed);
    // Intentionally omit `onSearch` from deps — every keystroke would
    // otherwise re-fire if the parent recreated the callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced, dismissed, focused]);

  const handleChangeText = React.useCallback(
    (next: string) => {
      setDismissed(false);
      onChange(next);
      if (next.trim().length === 0) onClear?.();
    },
    [onChange, onClear],
  );

  const handleSelect = React.useCallback(
    (venue: VenueSuggestion) => {
      setDismissed(true);
      onSelect(venue);
    },
    [onSelect],
  );

  const handleFocus = React.useCallback(() => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
    setFocused(true);
  }, []);

  const handleBlur = React.useCallback(() => {
    blurTimerRef.current = setTimeout(() => {
      setFocused(false);
      blurTimerRef.current = null;
    }, 150);
  }, []);

  const showResults = !dismissed && focused && value.trim().length > 0;

  return (
    <View testID={testID} style={styles.wrap}>
      <View
        style={[
          styles.inputWrap,
          {
            borderColor: highlighted ? colors.accentStrong : 'transparent',
            backgroundColor: colors.surfaceRaised,
          },
        ]}
      >
        <MapPin size={18} color={colors.muted} strokeWidth={1.8} />
        <TextInput
          value={value}
          onChangeText={handleChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.faint}
          autoCapitalize="words"
          autoCorrect={false}
          onFocus={handleFocus}
          onBlur={handleBlur}
          style={[styles.input, { color: colors.ink }]}
          testID={testID ? `${testID}-input` : undefined}
        />
        {loading && showResults ? (
          <ActivityIndicator size="small" color={colors.muted} />
        ) : null}
        {trailing}
      </View>

      {notice && !dismissed && value.trim().length > 0 ? notice : null}

      {showResults && suggestions.length > 0 ? (
        <View style={[styles.list, FLOAT_SHADOW, { borderColor: colors.rule, backgroundColor: colors.float }]}>
          {suggestions.map((venue) => (
            <Pressable
              key={venue.id}
              onPress={() => handleSelect(venue)}
              accessibilityRole="button"
              accessibilityLabel={`Select ${venue.name}`}
              testID={testID ? `${testID}-row-${venue.id}` : undefined}
              style={({ pressed }) => [
                styles.row,
                pressed && { backgroundColor: colors.surfaceRaised },
              ]}
            >
              <Search size={16} color={colors.muted} strokeWidth={1.8} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.rowName, { color: colors.ink }]} numberOfLines={1}>
                  {venue.name}
                </Text>
                {venue.formattedAddress ?? venue.city ? (
                  <Text style={[styles.rowMeta, { color: colors.muted }]} numberOfLines={1}>
                    {venue.formattedAddress ??
                      [venue.city, venue.stateRegion].filter(Boolean).join(', ')}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 6,
  },
  // Datebook `.in`: a filled field, no outline at rest (FormField's look).
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: RADII.sm,
    minHeight: 48,
    paddingLeft: 16,
    paddingRight: 6,
  },
  input: {
    flex: 1,
    // On web an <input> won't shrink below its default width without this.
    minWidth: 0,
    minHeight: 46,
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.body.fontSize,
    padding: 0,
  },
  // Suggestions float over the form: the one Datebook shadow plus a rule ring.
  list: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    padding: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: RADII.xs,
  },
  rowName: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  rowMeta: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
    marginTop: 2,
  },
});
