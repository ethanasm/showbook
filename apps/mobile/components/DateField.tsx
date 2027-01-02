/**
 * DateField: a date input that can be typed or picked.
 *
 * Typing takes anything `parseToIso` reads ("Aug 5, 2018", "8/5/18",
 * "2018-08-05"). The calendar button opens the Shows tab's month grid in a
 * sheet, with steppers for the month and the year. The parent holds the raw
 * text while the field is being typed in and YYYY-MM-DD once it is left.
 */

import React from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { Calendar, ChevronLeft, ChevronRight } from '@/lib/icons';
import { localIsoDate } from '@showbook/shared';

import { CalendarGrid } from './CalendarGrid';
import { FormField } from './FormField';
import { Sheet } from './Sheet';
import { Button } from './design-system';
import { normalizeDashes, normalizeDateInput, parseToIso } from '@/lib/dateInput';
import {
  dateFieldText,
  initialPickerCursor,
  stepPickerMonth,
  stepPickerYear,
} from '@/lib/date-picker';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const NO_EVENTS = {};

export interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  highlighted?: boolean;
  flex?: number;
  testID?: string;
}

export function DateField({
  label,
  value,
  onChange,
  error,
  highlighted,
  flex,
  testID,
}: DateFieldProps): React.JSX.Element {
  const { colors } = useTheme().tokens;
  // What is in the input while it has focus; null shows the stored value.
  const [draft, setDraft] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);

  return (
    <>
      <FormField
        label={label}
        highlighted={highlighted}
        flex={flex}
        value={draft ?? dateFieldText(value)}
        onFocus={() => setDraft(dateFieldText(value))}
        onChangeText={(v) => {
          // iOS smart punctuation can swap a hyphen for an en dash, which
          // looks the same and fails the date check.
          const next = normalizeDashes(v);
          setDraft(next);
          onChange(next);
        }}
        onBlur={() => {
          setDraft(null);
          const iso = normalizeDateInput(value);
          if (iso !== value) onChange(iso);
        }}
        placeholder="Aug 5, 2018"
        autoCorrect={false}
        error={error}
        testID={testID}
        trailing={
          <Pressable
            onPress={() => {
              // Otherwise the keyboard stays up behind the calendar.
              Keyboard.dismiss();
              setOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Pick ${label.toLowerCase()} from a calendar`}
            testID={testID ? `${testID}-calendar` : undefined}
            style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
          >
            <Calendar size={20} color={colors.ink} strokeWidth={2} />
          </Pressable>
        }
      />
      <DatePickerSheet
        open={open}
        title={label}
        value={value}
        onClose={() => setOpen(false)}
        onPick={(iso) => {
          setDraft(null);
          onChange(iso);
          setOpen(false);
        }}
      />
    </>
  );
}

/** The calendar on its own, for a screen that only needs a day picked. */
export function DatePickerSheet({
  open,
  title,
  value,
  min,
  onClose,
  onPick,
}: {
  open: boolean;
  title: string;
  value: string;
  /** The first day that can be picked. */
  min?: string;
  onClose: () => void;
  onPick: (iso: string) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const today = localIsoDate();
  const [cursor, setCursor] = React.useState(() => initialPickerCursor(value, today));

  // Each opening starts at the month of whatever the field holds by then.
  const wasOpen = React.useRef(open);
  React.useEffect(() => {
    if (open && !wasOpen.current) setCursor(initialPickerCursor(value, today));
    wasOpen.current = open;
  }, [open, value, today]);

  return (
    <Sheet open={open} onClose={onClose} fit estimatedContentHeight={460}>
      <View style={styles.sheet} testID="date-picker">
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          {title}
        </Text>
        <View style={styles.steppers}>
          <Stepper
            label={MONTHS[cursor.month]!}
            unit="month"
            onStep={(delta) => setCursor((c) => stepPickerMonth(c, delta, today))}
          />
          <Stepper
            label={String(cursor.year)}
            unit="year"
            onStep={(delta) => setCursor((c) => stepPickerYear(c, delta, today))}
          />
        </View>
        <CalendarGrid
          year={cursor.year}
          month={cursor.month}
          events={NO_EVENTS}
          todayISO={today}
          selectedISO={parseToIso(value)}
          onSelectDay={onPick}
          minISO={min}
          testID="date-picker-grid"
        />
        <Button label="Today" variant="secondary" fullWidth onPress={() => onPick(today)} />
      </View>
    </Sheet>
  );
}

function Stepper({
  label,
  unit,
  onStep,
}: {
  label: string;
  unit: 'month' | 'year';
  onStep: (delta: -1 | 1) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View style={[styles.stepper, { backgroundColor: colors.surfaceRaised }]}>
      <Pressable
        onPress={() => onStep(-1)}
        accessibilityRole="button"
        accessibilityLabel={`Previous ${unit}`}
        style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
      >
        <ChevronLeft size={20} color={colors.ink} strokeWidth={2} />
      </Pressable>
      <Text
        accessibilityLiveRegion="polite"
        numberOfLines={1}
        style={[styles.stepperLabel, { color: colors.ink }]}
      >
        {label}
      </Text>
      <Pressable
        onPress={() => onStep(1)}
        accessibilityRole="button"
        accessibilityLabel={`Next ${unit}`}
        style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
      >
        <ChevronRight size={20} color={colors.ink} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  sheet: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 14 },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  steppers: { flexDirection: 'row', gap: 8 },
  stepper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: RADII.pill,
  },
  stepperLabel: {
    flexShrink: 1,
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
});
