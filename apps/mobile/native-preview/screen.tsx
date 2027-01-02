/** Updates the test widget, and shows what iOS says it has of that and of the Live Activity. */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { liveActivityNative } from '@/lib/live-activity/native';
import { nextShow } from '@/lib/native-preview-countdown';

export default function NativePreview(): React.JSX.Element {
  const [result, setResult] = React.useState('nothing yet');
  const [live, setLive] = React.useState('');
  React.useEffect(() => {
    const timer = setInterval(() => setLive(liveActivityNative?.running() ? 'activity running' : 'no activity'), 1_000);
    return () => clearInterval(timer);
  }, []);
  const show = (status: string) => async () => {
    // iOS can take very long to answer, or never does, on a busy Mac: ask again rather than wait.
    for (let tries = 1; tries <= 5; tries++) {
      let limit: ReturnType<typeof setTimeout> | undefined;
      try {
        nextShow.updateSnapshot({ title: 'Test show', status });
        const [entry] = await Promise.race([
          nextShow.getTimeline(),
          new Promise<never>((_, reject) => {
            limit = setTimeout(() => reject(new Error('no answer in 20 seconds')), 20_000);
          }),
        ]);
        return setResult(`widget ${entry?.props.status ?? 'empty'}`);
      } catch (err) {
        setResult(`try ${tries} failed: ${String(err)}`);
      } finally {
        clearTimeout(limit);
      }
    }
  };
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 24, padding: 24, backgroundColor: 'white' }}>
      {['soon', 'over'].map((status) => (
        <Pressable key={status} accessibilityRole="button" testID={`preview-${status}`} onPress={() => void show(status)()}>
          <Text style={{ fontSize: 20 }}>{status}</Text>
        </Pressable>
      ))}
      <Text testID="preview-result">{result}</Text>
      <Text>{live}</Text>
    </View>
  );
}
