/**
 * ShowFormFields — shared form body for the mobile add/edit show
 * screens. Owns the kind segmented control, the title field (whose
 * label flips by kind), the venue typeahead, the date pair, the
 * kind-specific fields (tour / production / end date), the
 * `LineupEditor`, the seat / tickets / price fields and the note.
 *
 * Edit shows it all on one page. Add shows it in two parts: `show` (what,
 * where, when), then `ticket`.
 *
 * State lives on the parent — this component is a stateless renderer
 * that calls back into `set` for every field change.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { X as XIcon } from '@/lib/icons';

import { DateField } from './DateField';
import { FormField, FormRow } from './FormField';
import { VenueTypeahead, type VenueSuggestion } from './VenueTypeahead';
import { DailyLimitNotice } from './DailyLimitNotice';
import type { DailyLimitInfo } from '@/lib/daily-limit';
import { LineupEditor } from './LineupEditor';
import { Collapsible } from './Collapsible';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { cleanPriceInput } from '@/lib/price';
import { InputMaxLength } from '@showbook/shared';
import { TICKET_COUNT_INPUT_MAX } from '@/lib/showForm';
import type {
  PerformerRow,
  ShowFormKind,
  ShowFormValues,
} from '@/lib/showForm';

export interface ShowFormErrors {
  title?: string;
  venue?: string;
  date?: string;
  time?: string;
  endDate?: string;
  ticketCount?: string;
  pricePaid?: string;
}

const KIND_OPTIONS: { value: ShowFormKind; label: string }[] = [
  { value: 'concert', label: 'Concert' },
  { value: 'theatre', label: 'Theatre' },
  { value: 'comedy', label: 'Comedy' },
  { value: 'festival', label: 'Festival' },
];

const TITLE_LABEL: Record<ShowFormKind, string> = {
  concert: 'Artist or show',
  theatre: 'Production',
  comedy: 'Artist or show',
  festival: 'Festival name',
};

const TITLE_PLACEHOLDER: Record<ShowFormKind, string> = {
  concert: 'Who played?',
  theatre: 'Name of the show',
  comedy: 'Who performed?',
  festival: 'Name of the festival',
};

const MORE_LABEL: Record<ShowFormKind, string> = {
  concert: 'Lineup and tour',
  theatre: 'Cast',
  comedy: 'Lineup',
  festival: 'Lineup',
};

export interface ShowFormFieldsProps {
  values: ShowFormValues;
  set: <K extends keyof ShowFormValues>(key: K, next: ShowFormValues[K]) => void;
  venueSuggestions: VenueSuggestion[];
  venueLoading: boolean;
  onVenueSearch: (q: string) => void;
  /**
   * Set when Google Places venue search is paused by a daily limit. The
   * field shows the notice under the input; venues already in Showbook
   * still come back as suggestions and a hand-typed venue still saves.
   */
  venueDailyLimit?: DailyLimitInfo | null;
  /** Fired when the venue box is emptied (ends the Places search session). */
  onVenueSearchCleared?: () => void;
  /**
   * Optional hook for Google Places suggestions (those that carry a
   * `placeId`). The parent screen is responsible for materializing the
   * place into a real venue via `venues.createFromPlace` and then
   * setting the resulting venue on the form. When absent, place
   * suggestions are treated as inert.
   */
  onSelectPlace?: (placeId: string, suggestion: VenueSuggestion) => void;
  /**
   * Per-field validation errors rendered inline under the matching
   * input. The parent screen owns the validation logic and clears
   * errors as the user types (handled here automatically via the
   * `clearError` callback wired into each `onChangeText`).
   */
  errors?: ShowFormErrors;
  clearError?: (key: keyof ShowFormErrors) => void;
  /**
   * Festival-only entry into the poster OCR sheet. When provided and
   * kind is "festival" the form renders an "Extract lineup from poster"
   * pill above the lineup editor. The parent screen owns the sheet so
   * the picker can navigate from the right route context.
   */
  onExtractLineup?: () => void;
  /**
   * Theatre-only entry into the playbill cast OCR sheet. When provided
   * and kind is "theatre" the form renders an "Extract cast from
   * playbill" pill above the lineup editor (the mobile twin of the web
   * Add flow's playbill upload). The parent screen owns the sheet.
   */
  onExtractCast?: () => void;
  /** Which half to show. Both when unset (Edit). */
  part?: 'show' | 'ticket';
  /** Beside the date, except for a festival, whose last day sits there. */
  timeSlot?: React.ReactNode;
  /** Under the date row: Add's "Choose the performance later". */
  belowDateSlot?: React.ReactNode;
  /** Above the seat: Add's "I have tickets". */
  ticketSlot?: React.ReactNode;
  /** False hides the seat, tickets and price: there is no ticket. */
  showTicketFields?: boolean;
  /** Fields the Add chat just filled, highlighted for a moment. */
  highlightedFields?: ReadonlySet<'kind' | 'title' | 'venue' | 'date' | 'seat'>;
}

export function ShowFormFields({
  values,
  set,
  venueSuggestions,
  venueLoading,
  onVenueSearch,
  venueDailyLimit,
  onVenueSearchCleared,
  onSelectPlace,
  errors,
  clearError,
  onExtractLineup,
  onExtractCast,
  part,
  timeSlot,
  belowDateSlot,
  ticketSlot,
  showTicketFields = true,
  highlightedFields,
}: ShowFormFieldsProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  const isFestival = values.kind === 'festival';
  const isTheatre = values.kind === 'theatre';

  // The title field is polymorphic: concert/comedy persist it as the
  // headliner name (performerName cap), theatre/festival as the
  // production / festival name (productionName cap). Cap the input to
  // whichever the current kind maps to so the client never lets through
  // a value the server-side zod schema will reject.
  const titleMaxLength =
    isTheatre || isFestival
      ? InputMaxLength.productionName
      : InputMaxLength.performerName;

  const showPart = (
    <>
      <View style={styles.kindRow} accessibilityRole="radiogroup" accessibilityLabel="Kind of show" testID="kind-picker">
        {KIND_OPTIONS.map(({ value, label }) => {
          const on = values.kind === value;
          return (
            <Pressable
              key={value}
              onPress={() => {
                if (!on) void hapticSelection();
                set('kind', value);
              }}
              accessibilityRole="radio"
              aria-checked={on}
              accessibilityLabel={label}
              style={({ pressed }) => [
                styles.kind,
                {
                  backgroundColor: on
                    ? colors.accent
                    : pressed
                      ? colors.surfaceHover
                      : colors.surfaceRaised,
                },
              ]}
            >
              <Text style={[styles.kindLabel, { color: on ? colors.accentText : colors.ink }]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <FormField
        label={TITLE_LABEL[values.kind]}
        highlighted={highlightedFields?.has('title')}
        value={values.title}
        onChangeText={(v) => {
          set('title', v);
          clearError?.('title');
        }}
        placeholder={TITLE_PLACEHOLDER[values.kind]}
        autoCapitalize="words"
        maxLength={titleMaxLength}
        error={errors?.title}
        testID="title-input"
      />

      <FormField label="Venue" error={errors?.venue} highlighted={highlightedFields?.has('venue')}>
        <VenueTypeahead
          highlighted={highlightedFields?.has('venue')}
          trailing={
            values.venue ? (
              <Pressable
                onPress={() => set('venue', null)}
                accessibilityRole="button"
                accessibilityLabel="Clear venue"
                hitSlop={4}
                style={({ pressed }) => [
                  styles.clearBtn,
                  pressed && { backgroundColor: colors.surfaceHover },
                ]}
              >
                <XIcon size={18} color={colors.muted} strokeWidth={2} />
              </Pressable>
            ) : null
          }
          value={values.venueQuery}
          onChange={(v) => {
            set('venueQuery', v);
            if (values.venue && v !== values.venue.name) {
              set('venue', null);
            }
            clearError?.('venue');
          }}
          onSelect={(venue) => {
            if (venue.placeId) {
              // Google Places hit — defer to the parent so it can call
              // `venues.createFromPlace` and set the resulting real
              // venue. We still echo the name into the query so the
              // user sees the tap registered while the network call
              // settles.
              set('venueQuery', venue.name);
              clearError?.('venue');
              onSelectPlace?.(venue.placeId, venue);
              return;
            }
            set('venue', {
              id: venue.id,
              name: venue.name,
              city: venue.city ?? null,
              stateRegion: venue.stateRegion ?? null,
              country: venue.country ?? null,
            });
            set('venueQuery', venue.name);
            clearError?.('venue');
          }}
          onSearch={onVenueSearch}
          onClear={onVenueSearchCleared}
          notice={
            venueDailyLimit && !values.venue ? (
              <DailyLimitNotice
                compact
                limit={venueDailyLimit}
                hint="You can still type the venue by hand."
              />
            ) : null
          }
          suggestions={venueSuggestions}
          loading={venueLoading}
          placeholder={isFestival ? 'Festival grounds' : 'Search venues'}
          testID="venue-typeahead"
        />
        {values.venue ? (
          <Text style={[styles.venueMatch, { color: colors.positive }]} numberOfLines={1}>
            {['Matched', [values.venue.name, values.venue.city].filter(Boolean).join(', ')].join(': ')}
          </Text>
        ) : null}
      </FormField>

      <FormRow>
        <DateField
          label={isFestival ? 'First day' : 'Performance date'}
          highlighted={highlightedFields?.has('date')}
          flex={1}
          value={values.date}
          onChange={(v) => {
            set('date', v);
            clearError?.('date');
          }}
          error={errors?.date}
          testID="date-input"
        />
        {isFestival ? (
          <DateField
            label="Last day"
            flex={1}
            value={values.endDate}
            onChange={(v) => {
              set('endDate', v);
              clearError?.('endDate');
            }}
            error={errors?.endDate}
            testID="end-date-input"
          />
        ) : (
          timeSlot
        )}
      </FormRow>

      {belowDateSlot}
    </>
  );

  const lineup = (
    <>
      {values.kind === 'concert' ? (
        <FormField
          label="Tour name (optional)"
          value={values.tourName}
          onChangeText={(v) => set('tourName', v)}
          placeholder="World tour, residency, …"
          maxLength={InputMaxLength.tourName}
        />
      ) : null}

      <LineupEditor
        rows={values.performers}
        onChange={(rows: PerformerRow[]) => set('performers', rows)}
        kind={values.kind}
        secondaryAction={
          isFestival && onExtractLineup
            ? {
                label: 'From a poster',
                accessibilityLabel: 'Extract lineup from poster',
                onPress: onExtractLineup,
                testID: 'extract-lineup-from-poster',
              }
            : isTheatre && onExtractCast
              ? {
                  label: 'From a playbill',
                  accessibilityLabel: 'Extract cast from playbill',
                  onPress: onExtractCast,
                  testID: 'extract-cast-from-playbill',
                }
              : undefined
        }
        testID="lineup-editor"
      />

    </>
  );

  const ticketPart = (
    <>
      {ticketSlot}
      {showTicketFields ? (
        <>
          {!isFestival ? (
            <FormField
              label="Seat or section"
              highlighted={highlightedFields?.has('seat')}
              value={values.seat}
              onChangeText={(v) => set('seat', v)}
              placeholder="Section, row, seat"
              maxLength={InputMaxLength.seat}
              testID="seat-input"
            />
          ) : null}
          <FormRow>
            <FormField
              label="Tickets"
              flex={1}
              value={values.ticketCount}
              onChangeText={(v) => {
                set('ticketCount', v);
                clearError?.('ticketCount');
              }}
              error={errors?.ticketCount}
              maxLength={TICKET_COUNT_INPUT_MAX}
              testID="ticket-count-input"
              placeholder="1"
              keyboardType="numeric"
            />
            <FormField
              label="Total paid · USD"
              flex={1.3}
              value={values.pricePaid}
              onChangeText={(v) => {
                set('pricePaid', cleanPriceInput(v));
                clearError?.('pricePaid');
              }}
              error={errors?.pricePaid}
              placeholder="0.00"
              keyboardType="decimal-pad"
            />
          </FormRow>
        </>
      ) : null}

      <FormField
        label="Private note"
        value={values.notes}
        onChangeText={(v) => set('notes', v)}
        placeholder="Only you can see this"
        multiline
        numberOfLines={4}
        maxLength={InputMaxLength.notes}
        testID="notes-input"
      />
    </>
  );

  return (
    <View style={styles.wrap}>
      {part !== 'ticket' ? showPart : null}
      {part === undefined ? lineup : null}
      {part !== 'show' ? ticketPart : null}
      {part === 'ticket' ? (
        <Collapsible
          label={MORE_LABEL[values.kind]}
          testID="more-details"
          revealWhen={values.performers.length > 0}
          flush
        >
          {lineup}
        </Collapsible>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 16,
  },
  kindRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  // Soft-filled, accent when picked. They wrap when the text is large.
  kind: {
    flexGrow: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: RADII.sm,
  },
  kindLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  clearBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  venueMatch: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
  },
});
