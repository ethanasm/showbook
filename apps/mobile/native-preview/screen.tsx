/** Starts, updates and ends the test widget and Live Activity, and shows what iOS says it has. */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { nextShow, showActivity } from '@/lib/native-preview-countdown';

const title = 'Test show';

/** iOS can take very long to answer, or never does, on a busy Mac. */
function inTime<T>(answer: Promise<T>): Promise<T> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    answer,
    new Promise<never>((_, reject) => {
      limit = setTimeout(() => reject(new Error('no answer in 20 seconds')), 20_000);
    }),
  ]).finally(() => clearTimeout(limit));
}

export default function NativePreview(): React.JSX.Element {
  const [result, setResult] = React.useState('nothing yet');
  const act = (name: string, status: string, run: () => Promise<unknown> | void) => async () => {
    try {
      await inTime(Promise.resolve(run()));
    } catch (err) {
      return setResult(`${name} failed: ${String(err)}`);
    }
    // Ask for the widget again rather than wait. What was started is not started twice.
    for (let tries = 1; tries <= 5; tries++) {
      try {
        nextShow.updateSnapshot({ title, status });
        const [entry] = await inTime(nextShow.getTimeline());
        return setResult(`${name}: ${showActivity.getInstances().length} running, widget ${entry?.props.status ?? 'empty'}`);
      } catch (err) {
        setResult(`${name}, try ${tries} failed: ${String(err)}`);
      }
    }
  };
  const buttons = {
    Start: act('started', 'soon', () => {
      showActivity.start({ title, status: 'soon' }, 'showbook:///native-preview');
    }),
    Update: act('updated', 'now', () =>
      Promise.all(showActivity.getInstances().map((a) => a.update({ title, status: 'now' }))),
    ),
    End: act('ended', 'over', () =>
      Promise.all(showActivity.getInstances().map((a) => a.end('immediate'))),
    ),
  };
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 24, padding: 24, backgroundColor: 'white' }}>
      {Object.entries(buttons).map(([label, onPress]) => (
        <Pressable key={label} accessibilityRole="button" testID={`preview-${label}`} onPress={() => void onPress()}>
          <Text style={{ fontSize: 20 }}>{label}</Text>
        </Pressable>
      ))}
      <Text testID="preview-result">{result}</Text>
    </View>
  );
}
