/**
 * TimeField: a start time that is typed ("7:30 PM", "19:30"). The parent holds
 * the raw text while it is being typed in and HH:MM once the field is left.
 */

import React from 'react';
import { formatClockTime } from '@showbook/shared';

import { FormField } from './FormField';
import { parseTime } from '@/lib/timeInput';

export function TimeField({
  value,
  onChange,
  label,
  error,
  flex,
  testID,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  error?: string;
  flex?: number;
  testID?: string;
}): React.JSX.Element {
  const [draft, setDraft] = React.useState<string | null>(null);
  const shown = formatClockTime(value) || value;
  return (
    <FormField
      label={label}
      flex={flex}
      value={draft ?? shown}
      onFocus={() => setDraft(shown)}
      onChangeText={(v) => {
        setDraft(v);
        onChange(v);
      }}
      onBlur={() => {
        setDraft(null);
        const time = parseTime(value);
        if (time && time !== value) onChange(time);
      }}
      placeholder="7:30 PM"
      autoCorrect={false}
      autoCapitalize="characters"
      error={error}
      testID={testID}
    />
  );
}
